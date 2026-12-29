/**
 * RAG test suite — uses Node.js built-in test runner (node:test).
 *
 * Run with:
 *   npm run test:rag
 *
 * All tests are deterministic and offline (no MongoDB or live AI/embedding calls).
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dir = dirname(fileURLToPath(import.meta.url));
const FIXTURE_PATH = resolve(__dir, "fixtures/constitution_excerpt.txt");

// ─── 1. Chunking tests ────────────────────────────────────────────────────────
import {
  chunkConstitutionText,
  TARGET_MAX_CHARS,
  HARD_MAX_CHARS,
  AMENDMENT_NOTE_FLAG_REASON,
} from "../../services/rag/chunk.service.js";

describe("chunkConstitutionText", () => {

  test("produces at least one chunk from non-empty text", () => {
    const text = `PART I\nARTICLE 1\nName and territory of the Union.\n(1) India, that is Bharat, shall be a Union of States.`;
    const chunks = chunkConstitutionText(text);
    assert.ok(chunks.length >= 1, "expected at least 1 chunk");
  });

  test("captures Part heading in citation", () => {
    const text = `PART III\nARTICLE 12\nDefinition.`;
    const chunks = chunkConstitutionText(text);
    const artChunk = chunks.find((c) => c.citation.article === "12");
    assert.ok(artChunk, "expected a chunk with article=12");
    assert.equal(artChunk.citation.part, "III");
  });

  test("captures Schedule heading", () => {
    const text = `SEVENTH SCHEDULE\n(Article 246)\nList I`;
    const chunks = chunkConstitutionText(text);
    const schedChunk = chunks.find((c) => c.citation.schedule === "SEVENTH");
    assert.ok(schedChunk, "expected a chunk with schedule=SEVENTH");
  });

  test("flags short/garbled passages", () => {
    const text = `PART I\nARTICLE 1\nX`;
    const chunks = chunkConstitutionText(text);
    const short = chunks.find((c) => c.citation.article === "1");
    assert.ok(short, "expected short Article 1 chunk");
    assert.equal(short.flagged, true);
  });

  test("chunkIndex is sequential starting at 0", () => {
    const text = `PART I\nARTICLE 1\nContent one.\nARTICLE 2\nContent two.`;
    const chunks = chunkConstitutionText(text);
    chunks.forEach((c, i) => assert.equal(c.chunkIndex, i));
  });

  test("citation.raw is populated", () => {
    const text = `PART II\nARTICLE 5\nCitizenship at the commencement of the Constitution.`;
    const chunks = chunkConstitutionText(text);
    const artChunk = chunks.find((c) => c.citation.article);
    assert.ok(artChunk?.citation.raw, "expected citation.raw to be set");
  });

  test("handles empty text without throwing", () => {
    const chunks = chunkConstitutionText("");
    assert.deepEqual(chunks, []);
  });

  test("does not let amendment footnotes overwrite current Article citation", () => {
    const text = `PART III\n19. Protection of certain rights regarding freedom of speech, etc.—\n(1) All citizens shall have the right—\n(a) to freedom of speech and expression;\n1. Ins. by the Constitution (First Amendment) Act, 1951.`;
    const chunks = chunkConstitutionText(text);
    const art19 = chunks.find((c) => c.citation.article === "19");
    assert.ok(art19, "expected Article 19 chunk");
    assert.equal(art19.citation.part, "III");
    assert.ok(chunks.every((c) => c.citation.article !== "1"), "footnote '1. Ins.' must not become Article 1");
  });

  test("rejects non-numeral PART prose such as PART OF and PART THEREOF while recognizing valid Constitution Parts", () => {
    const text = [
      "PART III",
      "21. Protection of life and personal liberty.—No person shall be deprived of his life.",
      "PART OF the territory shall remain protected under this article.",
      "PART THEREOF may be regulated by Parliament.",
      "part in the proceedings of the House.",
      "Part shall, subject to the provisions of any law, remain in force.",
      "PART A—General.",
      "[PART IX",
      "243. Definitions.—In this Part, unless the context otherwise requires, Panchayat means an institution.",
      "[PART IXA",
      "243P. Definitions.—In this Part, Committee means a Committee constituted under article 243S.",
      "PART XXV",
      "395. Repeals.—The Indian Independence Act, 1947 is hereby repealed.",
    ].join("\n");

    const chunks = chunkConstitutionText(text);
    const partLabels = chunks.map((c) => c.citation.part);
    assert.ok(!partLabels.includes("OF"), "PART OF must not become a Part");
    assert.ok(!partLabels.includes("THEREOF"), "PART THEREOF must not become a Part");
    assert.ok(!partLabels.includes("IN"), "part in must not become a Part");
    assert.ok(!partLabels.includes("SHALL"), "Part shall must not become a Part");
    assert.ok(!partLabels.includes("A"), "PART A must not become a Part");

    const art21 = chunks.find((c) => c.citation.article === "21");
    assert.equal(art21?.citation.part, "III");
    assert.ok(art21?.text.includes("PART OF the territory"));
    assert.ok(art21?.text.includes("PART THEREOF may be regulated"));

    assert.equal(chunks.find((c) => c.citation.article === "243")?.citation.part, "IX");
    assert.equal(chunks.find((c) => c.citation.article === "243P")?.citation.part, "IXA");
    assert.equal(chunks.find((c) => c.citation.article === "395")?.citation.part, "XXV");
  });

  test("ignores numbered footnotes (including overlapping numbers and split lines) while detecting real and alphanumeric Articles", () => {
    const text = [
      "PART III",
      "21. Protection of life and personal liberty.—No person shall be deprived of his life or personal liberty except according to procedure established by law.",
      "2",
      "[21A. Right to education.—The State shall provide free and compulsory education to all children of the age of six to fourteen years.]",
      "1. Subs. by the Constitution (First Amendment) Act, 1951, s. 3, for certain words (w.e.f. 18-6-1951).",
      "2.  Ins. by the Constitution (Eighty-sixth Amendment) Act, 2002, s. 2 (w.e.f. 1-4-2010).",
      "3. Omitted by the Constitution (Forty-fourth Amendment) Act, 1978, s. 2 (w.e.f. 20-6-1979).",
      "2. Sub-heading \"Right to Property\" omitted by s. 5, ibid. (w.e.f. 20-6-1979).",
      "2.",
      "Ins. by split-line footnote (w.e.f. 1-1-2000).",
      "PART XII",
      "300A. Persons not to be deprived of property save by authority of law.—No person shall be deprived of his property save by authority of law.",
      "PART XX",
      "368.",
      "1",
      "[Power of Parliament to amend the Constitution and procedure therefor].—(1) Notwithstanding anything in this Constitution, Parliament may amend this Constitution.",
    ].join("\n");

    const chunks = chunkConstitutionText(text);

    assert.ok(
      chunks.every((c) => !["1", "2", "3"].includes(c.citation.article)),
      `footnote numbers 1/2/3 must not create Article citations; saw: ${JSON.stringify(chunks.map((c) => c.citation))}`
    );

    const art21a = chunks.find((c) => c.citation.article === "21A" && !c.isNote);
    assert.ok(art21a, "expected Article 21A chunk");
    assert.equal(art21a.citation.part, "III");
    assert.equal(art21a.citation.raw, "Part III, Article 21A");
    assert.ok(!art21a.text.includes("2.  Ins. by the Constitution (Eighty-sixth Amendment) Act, 2002"));

    const art21aNotes = chunks.filter((c) => c.citation.article === "21A" && c.isNote);
    assert.ok(art21aNotes.length >= 1, "expected separate amendment note chunk(s) for Article 21A");
    assert.ok(art21aNotes.every((n) => n.flagged === true && n.flagReason === AMENDMENT_NOTE_FLAG_REASON));
    assert.match(art21aNotes[0].citation.raw, /\(Amendment Note\)$/);
    const allArt21aNotesText = art21aNotes.map((n) => n.text).join("\n");
    assert.ok(allArt21aNotesText.includes("2.  Ins. by the Constitution (Eighty-sixth Amendment) Act, 2002"));
    assert.ok(allArt21aNotesText.includes("3. Omitted by the Constitution (Forty-fourth Amendment) Act, 1978"));
    assert.ok(allArt21aNotesText.includes("1. Subs. by the Constitution (First Amendment) Act, 1951"));

    const art300a = chunks.find((c) => c.citation.article === "300A");
    assert.ok(art300a, "expected alphanumeric Article 300A chunk");
    assert.equal(art300a.citation.part, "XII");
    assert.equal(art300a.citation.raw, "Part XII, Article 300A");

    const art368 = chunks.find((c) => c.citation.article === "368");
    assert.ok(art368, "expected split-line Article 368 chunk");
    assert.equal(art368.citation.part, "XX");
    assert.equal(art368.citation.raw, "Part XX, Article 368");
    assert.ok(art368.text.includes("Power of Parliament to amend the Constitution"));
  });

  test("handles valid Article numbers that overlap with footnote numbers (Articles 1, 2, 3)", () => {
    const text = [
      "PART I",
      "1. Name and territory of the Union.—(1) India, that is Bharat, shall be a Union of States.",
      "2. Admission or establishment of new States.—Parliament may by law admit into the Union, or establish, new States.",
      "1. Subs. by the Constitution (Seventh Amendment) Act, 1956, s. 2 (w.e.f. 1-11-1956).",
      "2. Ins. by the Constitution (Thirty-fifth Amendment) Act, 1974, s. 2 (w.e.f. 1-3-1975).",
      "3. Formation of new States and alteration of areas, boundaries or names of existing States.—Parliament may by law form a new State.",
    ].join("\n");

    const chunks = chunkConstitutionText(text);
    const art1 = chunks.find((c) => c.citation.article === "1" && !c.isNote);
    const art2 = chunks.find((c) => c.citation.article === "2" && !c.isNote);
    const art3 = chunks.find((c) => c.citation.article === "3" && !c.isNote);
    const art2Notes = chunks.filter((c) => c.citation.article === "2" && c.isNote);

    assert.equal(art1?.citation.raw, "Part I, Article 1");
    assert.equal(art2?.citation.raw, "Part I, Article 2");
    assert.ok(!art2?.text.includes("1. Subs. by the Constitution"), "footnote must stay separate from Article 2 provision text");
    assert.equal(art2Notes.length, 1);
    assert.equal(art2Notes[0].flagged, true);
    assert.ok(art2Notes[0].text.includes("1. Subs. by the Constitution"));
    assert.ok(art2Notes[0].text.includes("2. Ins. by the Constitution"));
    assert.equal(art3?.citation.raw, "Part I, Article 3");
    assert.equal(chunks.filter((c) => c.citation.article === "2" && !c.isNote).length, 1);
  });

  test("isolates Sixth Schedule sub-parts, Table of Contents, and Appendices from Constitution citations", () => {
    const text = [
      "CONTENTS",
      "PART I",
      "1. Name and territory of the Union.",
      "TWELFTH SCHEDULE—Municipalities.",
      "WE,  THE  PEOPLE  OF  INDIA,  having  solemnly  resolved  to  constitute India into a Republic.",
      "PART III",
      "14. Equality before law.—The State shall not deny to any person equality before the law.",
      "[article 14 or article 19]:",
      "SIXTH SCHEDULE",
      "PART I",
      "1. The North Cachar Hills District.",
      "APPENDIX I",
      "THE FIRST SCHEDULE",
      "PART III",
      "Article 2:",
      "2. Garati 76 Pochagar Haldibari 0.79",
    ].join("\n");

    const chunks = chunkConstitutionText(text);
    assert.equal(
      chunks.find((c) => c.text.includes("14. Equality before law"))?.citation.raw,
      "Part III, Article 14"
    );
    assert.equal(
      chunks.find((c) => c.text.includes("The North Cachar Hills District"))?.citation.raw,
      "SIXTH Schedule"
    );
    const appendixChunk = chunks.find((c) => c.text.includes("Garati 76 Pochagar"));
    assert.equal(appendixChunk?.citation.part, null);
    assert.equal(appendixChunk?.citation.article, null);
    assert.equal(appendixChunk?.citation.schedule, null);
  });

  test("resets Schedule context when a new Part begins", () => {
    const text = `TWELFTH SCHEDULE\n(Article 243W)\nMunicipalities\nPART III\nARTICLE 21\nProtection of life and personal liberty.`;
    const chunks = chunkConstitutionText(text);
    const art21 = chunks.find((c) => c.citation.article === "21");
    assert.ok(art21, "expected Article 21 chunk");
    assert.equal(art21.citation.schedule, null);
    assert.equal(art21.citation.part, "III");
    assert.equal(art21.citation.raw, "Part III, Article 21");
  });

  test("parses headings, clauses, footnotes, page headers, and schedule entries from Constitution PDF fixture", () => {
    const fixtureText = readFileSync(FIXTURE_PATH, "utf8")
      .split(/\r?\n/)
      .filter((line) => !line.startsWith("#"))
      .join("\n");

    const chunks = chunkConstitutionText(fixtureText);
    assert.ok(chunks.length >= 5, `expected >= 5 chunks from fixture, got ${chunks.length}`);

    const art1 = chunks.find((c) => c.citation.article === "1");
    assert.ok(art1, "expected Article 1 chunk");
    assert.equal(art1.citation.part, "I");
    assert.equal(art1.citation.schedule, null);
    assert.equal(art1.citation.raw, "Part I, Article 1");
    assert.match(art1.text, /\(3\) The territory of India shall comprise/);
    assert.equal(art1.flagged, false);

    const art19Chunks = chunks.filter((c) => c.citation.article === "19");
    assert.ok(art19Chunks.length >= 1, "expected Article 19 chunk(s)");
    assert.ok(art19Chunks.every((c) => c.citation.part === "III" && c.citation.schedule === null));
    assert.ok(
      art19Chunks.some((c) => c.text.includes("freedom of speech and expression")),
      "expected Article 19(1)(a) text"
    );
    assert.ok(
      art19Chunks.some((c) => c.text.includes("reasonable restrictions")),
      "expected Article 19(2) text across page header '10 THE CONSTITUTION OF INDIA'"
    );

    const art21 = chunks.find((c) => c.citation.article === "21");
    assert.ok(art21, "expected Article 21 chunk");
    assert.equal(art21.citation.part, "III");
    assert.equal(art21.citation.schedule, null);
    assert.equal(art21.citation.raw, "Part III, Article 21");
    assert.match(art21.text, /procedure\s+established by law/i);

    const seventh = chunks.find(
      (c) => c.citation.schedule === "SEVENTH" && c.text.includes("Defence  of  India")
    );
    assert.ok(seventh, "expected Seventh Schedule Union List chunk");
    assert.equal(seventh.citation.article, null, "Union List item '1. Defence...' must not be mislabeled as Article 1");
    assert.equal(seventh.citation.part, null);
    assert.equal(seventh.citation.raw, "SEVENTH Schedule");
  });

  test("attaches leading Part/Chapter headings to first Article instead of emitting heading-only chunks and preserves verbatim source text", () => {
    const text = [
      "PART I",
      "THE UNION AND ITS TERRITORY",
      "1. Name and territory of the Union.—(1) India, that is Bharat, shall be a Union of States.",
      "PART V",
      "THE UNION",
      "CHAPTER I.—THE EXECUTIVE",
      "The President and Vice-President",
      "52. The President of India.—There shall be a President of India.",
      "53. Executive power of the Union.—(1) The executive power of the Union shall be vested in the President.",
    ].join("\n");

    const chunks = chunkConstitutionText(text);

    assert.equal(
      chunks.filter((c) => c.citation.part && !c.citation.article).length,
      0,
      "no Part-heading-only chunk should be emitted before a Part's first Article"
    );

    const art1 = chunks.find((c) => c.citation.article === "1");
    assert.ok(art1, "expected Article 1 chunk");
    assert.equal(art1.citation.raw, "Part I, Article 1");
    assert.ok(art1.text.includes("PART I\nTHE UNION AND ITS TERRITORY"));
    assert.ok(art1.text.includes("1. Name and territory of the Union."));
    assert.ok(!art1.text.includes("Article 1"), "source text must not be rewritten to insert 'Article 1'");

    const art52 = chunks.find((c) => c.citation.article === "52");
    assert.ok(art52, "expected Article 52 chunk");
    assert.equal(art52.citation.raw, "Part V, Article 52");
    assert.equal(art52.flagged, false);
    assert.ok(art52.text.includes("PART V\nTHE UNION\nCHAPTER I.—THE EXECUTIVE"));
    assert.ok(art52.text.includes("52. The President of India."));
  });

  test("prevents Part or Schedule headings from leaking across boundaries", () => {
    const text = [
      "PART VII",
      "[The States in Part B of the First Schedule].—Omitted by the Constitution (Seventh Amendment) Act, 1956, s. 29 and Sch.",
      "PART VIII",
      "THE UNION TERRITORIES",
      "239. Administration of Union territories.—Save as otherwise provided by Parliament by law, every Union territory shall be administered by the President.",
      "FIRST SCHEDULE",
      "[Articles 1 and 4]",
      "I. THE STATES",
      "PART II",
      "CITIZENSHIP",
      "5. Citizenship at the commencement of the Constitution.—At the commencement of this Constitution, every person who has his domicile in the territory of India shall be a citizen of India.",
    ].join("\n");

    const chunks = chunkConstitutionText(text);
    const part8 = chunks.find((c) => c.citation.article === "239");
    assert.ok(part8);
    assert.equal(part8.citation.part, "VIII");
    assert.ok(!/\bPART VII\b/.test(part8.text), "PART VII must not leak into PART VIII");

    const art5 = chunks.find((c) => c.citation.article === "5");
    assert.ok(art5);
    assert.equal(art5.citation.schedule, null);
    assert.equal(art5.citation.part, "II");
    assert.ok(!/FIRST SCHEDULE/.test(art5.text), "FIRST SCHEDULE must not leak into PART II");
  });

  test("keeps Article 116 'Consolidated Fund of India to meet such expenditure' intact and respects bounded chunk limits", () => {
    const text = [
      "PART V",
      "THE UNION",
      "116. Votes on account, votes of credit and exceptional ",
      "grants.—(1)  Notwithstanding  anything  in  the  foregoing  provisions  of  this ",
      "Chapter, the House of the People shall have power— ",
      "(a) to   make   any   grant   in   advance   in   respect   of   the   estimated ",
      "expenditure for a part of any financial year pending the completion of ",
      "the  procedure  prescribed  in  article  113  for  the  voting  of  such  grant  and ",
      "the passing of the law in accordance with the provisions of article 114 in ",
      "relation to that expenditure; ",
      "(b) to  make  a  grant  for  meeting  an  unexpected  demand  upon  the ",
      "resources  of  India  when  on  account  of  the  magnitude  or  the  indefinite ",
      "character  of  the  service  the  demand  cannot  be  stated  with  the  details ",
      "ordinarily given in an annual financial statement; ",
      "(c) to  make  an  exceptional  grant  which  forms  no  part  of  the  current ",
      "service of any financial year, ",
      "and Parliament shall have power to authorise by law the withdrawal of moneys from ",
      "the Consolidated Fund of India for the purposes for which the said grants are made. ",
      "(2) The provisions of articles 113 and 114 shall have effect in relation to ",
      "the making of any grant under clause (1) and to any law to be made under that ",
      "clause as they have effect in relation to the making of a grant with regard to any ",
      "expenditure mentioned in the annual financial statement and the law to be made ",
      "for  the  authorisation  of  appropriation  of  moneys  out  of  the  Consolidated  Fund ",
      "of India to meet such expenditure. ",
    ].join("\n");

    const chunks = chunkConstitutionText(text);
    const art116Chunks = chunks.filter((c) => c.citation.article === "116");
    assert.equal(art116Chunks.length, 1, "Article 116 (~1550 chars) should remain intact within TARGET/HARD bounds");
    assert.ok(art116Chunks[0].text.length > TARGET_MAX_CHARS);
    assert.ok(art116Chunks[0].text.length <= HARD_MAX_CHARS);
    assert.match(
      art116Chunks[0].text,
      /Consolidated\s+Fund\s+of\s+India\s+to\s+meet\s+such\s+expenditure\./,
      "Consolidated Fund of India phrase must not be split"
    );
    assert.equal(art116Chunks[0].citation.clause, null, "multi-clause Article 116 chunk must not misattribute cl. (2)");
    assert.equal(art116Chunks[0].citation.raw, "Part V, Article 116");
  });

  test("splits oversized multi-clause Articles safely and assigns clause citation only to single-clause chunks", () => {
    const fillerSentence = " Parliament may by law make provision with respect to the procedure and conditions for exercising powers conferred by this clause in a fair and timely manner.";
    const longClause1 = `(1) ${fillerSentence.repeat(9).trim()}`;
    const longClause2 = `(2) ${fillerSentence.repeat(9).trim()}`;
    const longClause3 = `(3) ${fillerSentence.repeat(3).trim()}`;
    const text = [
      "PART XI",
      "256. Obligation of States and the Union.—The executive power of every State shall be so exercised as to ensure compliance with laws made by Parliament.",
      longClause1,
      longClause2,
      longClause3,
    ].join("\n");

    const chunks = chunkConstitutionText(text);
    const art256 = chunks.filter((c) => c.citation.article === "256" && !c.isNote);
    assert.ok(art256.length >= 2, "oversized Article should split into multiple bounded chunks");
    for (const ch of art256) {
      assert.ok(ch.text.length <= HARD_MAX_CHARS, `chunk length ${ch.text.length} exceeded HARD_MAX_CHARS ${HARD_MAX_CHARS}`);
    }
    const cl2Chunk = art256.find((c) => c.text.includes("(2)") && !c.text.includes("(1)") && !c.text.includes("(3)"));
    assert.ok(cl2Chunk, "expected standalone chunk for clause (2)");
    assert.equal(cl2Chunk.citation.clause, "2");
    assert.equal(cl2Chunk.citation.raw, "Part XI, Article 256, cl. (2)");
  });

  test("recognizes double-letter and PDF-spaced Part IXB Articles such as 243ZH and 243ZI", () => {
    const text = [
      "[PART IXB",
      "THE CO-OPERATIVE SOCIETIES",
      "243ZH. Definitions.—In this Part, unless the context otherwise requires, board means the board of directors of a co-operative society.",
      "2 4 3 Z I . Incorporation of co-operative societies.—Subject to the provisions of this Part, the Legislature of a State may make provisions.",
    ].join("\n");

    const chunks = chunkConstitutionText(text);
    assert.equal(chunks.find((c) => c.citation.article === "243ZH")?.citation.part, "IXB");
    assert.equal(chunks.find((c) => c.citation.article === "243ZI")?.citation.part, "IXB");
  });

  test("removes footer page-number/superscript artifacts and separates amendment notes while preserving surrounding Schedules", () => {
    const text = [
      "[ELEVENTH SCHEDULE",
      "(Article 243G)",
      "Powers, authority and responsibilities of Panchayats",
      "28. Public distribution system.",
      "29. Maintenance of community assets.]",
      "",
      "1. Eleventh Schedule added by the Constitution (Seventy-third Amendment) Act, 1992,",
      "s. 4 (w.e.f. 24-4-1993).",
      "",
      "350 ",
      " ",
      " ",
      "1",
      "[TWELFTH SCHEDULE",
      "(Article 243W)",
      "Powers, authority and responsibilities of Municipalities, etc.",
      "1. Urban planning including town planning.",
      "2. Regulation of land-use and construction of buildings.",
      "11 THE CONSTITUTION OF INDIA",
      "(Part XII.—Schedules)",
      "3. Planning for economic and social development.",
      "1",
      "[21A. Right to education.—The State shall provide free and compulsory education.]",
    ].join("\n");

    const chunks = chunkConstitutionText(text);
    const searchable = chunks.filter((c) => !c.flagged);

    assert.ok(
      chunks.every((c) => !/(?:^|\n)\s*350\s*(?:$|\n)/.test(c.text)),
      "standalone page number '350' must not appear in any chunk"
    );
    assert.ok(
      chunks.every((c) => !/(?:^|\n)\s*1\s*(?:$|\n)/.test(c.text)),
      "isolated superscript '1' must not appear in any chunk"
    );
    assert.ok(
      chunks.every((c) => !c.text.includes("11 THE CONSTITUTION OF INDIA") && !c.text.includes("")),
      "running header and PUA asterisk markers must be stripped"
    );

    const sch11 = searchable.find((c) => c.citation.schedule === "ELEVENTH");
    assert.ok(sch11, "Eleventh Schedule legal text must remain searchable");
    assert.ok(sch11.text.includes("29. Maintenance of community assets.]"));
    assert.ok(!sch11.text.includes("w.e.f. 24-4-1993"), "amendment footnote must not pollute Eleventh Schedule provision");

    const sch12 = searchable.find((c) => c.citation.schedule === "TWELFTH");
    assert.ok(sch12, "Twelfth Schedule legal text must remain searchable");
    assert.ok(sch12.text.includes("1. Urban planning including town planning."));
    assert.ok(sch12.text.includes("3. Planning for economic and social development."));

    const noteChunks = chunks.filter((c) => c.isNote);
    assert.equal(noteChunks.length, 1);
    assert.equal(noteChunks[0].flagged, true);
    assert.equal(noteChunks[0].flagReason, AMENDMENT_NOTE_FLAG_REASON);
    assert.equal(noteChunks[0].citation.raw, "ELEVENTH Schedule (Amendment Note)");
    assert.ok(noteChunks[0].text.includes("s. 4 (w.e.f. 24-4-1993)."));

    // Even an orphaned footer tail alone (`s. 4 (w.e.f. 24-4-1993).\n350\n\n1`) is cleanly stripped/isolated.
    const orphanChunks = chunkConstitutionText([
      "ELEVENTH SCHEDULE",
      "29. Maintenance of community assets.",
      "",
      "s. 4 (w.e.f. 24-4-1993).",
      "350",
      "",
      "1",
    ].join("\n"));
    assert.ok(orphanChunks.every((c) => !/(?:^|\n)\s*(?:350|1)\s*(?:$|\n)/.test(c.text)));
    assert.ok(!orphanChunks.find((c) => !c.flagged)?.text.includes("w.e.f. 24-4-1993"));
  });

  test("attaches 'Right to Constitutional Remedies' to Article 32, strips 32A superscript '1', and isolates 31D notes, 32A, and 33", () => {
    const text = [
      "PART III",
      "FUNDAMENTAL RIGHTS",
      "31D.  [Saving  of  laws  in  respect  of  anti-national  activities.].—Omitted by the Constitution (Forty-third Amendment) Act, 1977, s. 2 (w.e.f. 13-4-1978).",
      "",
      "1. Ins. by the Constitution (Fourth Amendment) Act, 1955, s. 3 (with retrospective effect).",
      "7. Ins. by the Constitution (Forty-second Amendment) Act, 1976, s. 5 (w.e.f. 03-01-1977).",
      "",
      "19 THE CONSTITUTION OF INDIA",
      "(Part III.—Fundamental Rights)",
      "",
      "Right to Constitutional Remedies",
      "32. Remedies  for  enforcement  of  rights  conferred  by  this  Part.—(1) The  right  to  move  the  Supreme  Court  by  appropriate  proceedings  for  the enforcement of the rights conferred by this Part is guaranteed.",
      "(2) The Supreme  Court shall have power to issue directions or orders or writs,  including  writs  in  the  nature  of habeas  corpus,  mandamus, prohibition, quo   warranto and certiorari, whichever   may   be   appropriate,   for   the enforcement of any of the rights conferred by this Part.",
      "(3) Without  prejudice  to  the  powers  conferred  on  the  Supreme  Court  by clauses (1) and (2), Parliament may by law empower any other court to exercise within the local limits of its jurisdiction all or any of the powers exercisable by the Supreme Court under clause (2).",
      "(4) The  right guaranteed  by this  article shall not be  suspended  except as otherwise provided for by this Constitution.",
      "1",
      "32A.  [Constitutional  validity  of  State  laws  not  to  be  considered  in proceedings   under   article 32.].—Omitted   by   the   Constitution (Forty-third Amendment) Act, 1977, s. 3 (w.e.f. 13-4-1978).",
      "2",
      "[33. Power of Parliament to modify the rights conferred by this Part in their application to Forces, etc.—Parliament may, by law, determine to what extent any of the rights conferred by this Part shall, in their application to,—",
      "(a) the members of the Armed Forces; or",
      "(b) the  members  of  the  Forces  charged  with  the maintenance of public order,",
      "be restricted  or abrogated  so  as  to  ensure  the  proper  discharge of  their duties and the maintenance of discipline among them.]",
      "",
      "1. Ins. by the Constitution (Forty-second Amendment) Act, 1976, s. 6 (w.e.f. 1-2-1977).",
      "2. Subs. by the Constitution (Fiftieth Amendment) Act, 1984, s. 2, for art. 33 (w.e.f. 11-9-1984).",
    ].join("\n");

    const chunks = chunkConstitutionText(text);

    // No heading-only chunk emitted for "Right to Constitutional Remedies".
    assert.equal(
      chunks.some((c) => c.text.trim() === "Right to Constitutional Remedies"),
      false,
      "heading-only chunk must not be emitted"
    );

    // Prior 31D amendment notes remain separate and flagged.
    const art31dNotes = chunks.filter((c) => c.citation.article === "31D" && c.isNote);
    assert.equal(art31dNotes.length, 1);
    assert.equal(art31dNotes[0].flagged, true);
    assert.ok(art31dNotes[0].text.includes("7. Ins. by the Constitution (Forty-second Amendment) Act, 1976"));

    // Article 32 carries the heading, preserves clauses (1)-(4), has no amendment-note leak,
    // no rewritten "Article 32" string, and no trailing superscript "1".
    const art32Chunks = chunks.filter((c) => c.citation.article === "32" && !c.isNote);
    assert.equal(art32Chunks.length, 1);
    const art32 = art32Chunks[0];
    assert.equal(art32.flagged, false);
    assert.equal(art32.citation.part, "III");
    assert.equal(art32.citation.article, "32");
    assert.equal(art32.citation.raw, "Part III, Article 32");
    assert.ok(art32.text.startsWith("Right to Constitutional Remedies\n32. Remedies"));
    assert.ok(art32.text.includes("(1)"));
    assert.ok(art32.text.includes("(2)"));
    assert.ok(art32.text.includes("(3)"));
    assert.ok(art32.text.includes("(4)"));
    assert.ok(art32.text.endsWith("otherwise provided for by this Constitution."));
    assert.ok(!art32.text.includes("Article 32"), "must preserve PDF source wording without adding 'Article 32'");
    assert.ok(!art32.text.includes("Fourth Amendment"), "prior 31D amendment notes must not leak into Article 32");
    assert.ok(!/(?:^|\n)\s*1\s*(?:$|\n)/.test(art32.text), "32A superscript '1' must not remain in Article 32");

    // Standalone superscript markers '1' and '2' do not become isolated chunks.
    assert.equal(
      chunks.some((c) => /^\s*[12]\s*$/.test(c.text)),
      false,
      "standalone footnote markers must not become chunks"
    );

    // Omitted Article 32A and Article 33 remain distinct chunks with accurate citations.
    const art32a = chunks.find((c) => c.citation.article === "32A" && !c.isNote);
    assert.ok(art32a, "expected Article 32A chunk");
    assert.equal(art32a.flagged, false);
    assert.equal(art32a.citation.part, "III");
    assert.equal(art32a.citation.raw, "Part III, Article 32A");
    assert.ok(art32a.text.startsWith("32A."));
    assert.ok(art32a.text.includes("Omitted"));

    const art33 = chunks.find((c) => c.citation.article === "33" && !c.isNote);
    assert.ok(art33, "expected Article 33 chunk");
    assert.equal(art33.flagged, false);
    assert.equal(art33.citation.part, "III");
    assert.equal(art33.citation.raw, "Part III, Article 33");
    assert.ok(art33.text.startsWith("[33."));
    assert.ok(!art33.text.includes("32A."));
    assert.ok(!art32a.text.includes("[33."));
  });
});

// ─── 2. Embedding tests ───────────────────────────────────────────────────────
import { getEmbeddingConfig, mockEmbed } from "../../services/rag/embed.service.js";

describe("mockEmbed & getEmbeddingConfig", () => {

  test("returns a 3072-element array", () => {
    const vec = mockEmbed("test text");
    assert.equal(vec.length, 3072);
  });

  test("returns floats (not integers)", () => {
    const vec = mockEmbed("hello");
    assert.ok(vec.every((v) => typeof v === "number"), "all elements should be numbers");
  });

  test("is deterministic for the same input", () => {
    const a = mockEmbed("constitution");
    const b = mockEmbed("constitution");
    assert.deepEqual(a, b);
  });

  test("produces different vectors for different inputs", () => {
    const a = mockEmbed("fundamental rights");
    const b = mockEmbed("directive principles");
    assert.notDeepEqual(a, b);
  });

  test("getEmbeddingConfig reflects active provider and model", () => {
    const prevProvider = process.env.EMBEDDING_PROVIDER;
    const prevModel = process.env.GOOGLE_EMBEDDING_MODEL;
    try {
      delete process.env.EMBEDDING_PROVIDER;
      delete process.env.GOOGLE_EMBEDDING_MODEL;
      assert.deepEqual(getEmbeddingConfig(), {
        provider: "google",
        model: "gemini-embedding-001",
        dimension: 3072,
      });

      process.env.EMBEDDING_PROVIDER = "mock";
      assert.deepEqual(getEmbeddingConfig(), {
        provider: "mock",
        model: "mock-char-3072",
        dimension: 3072,
      });
    } finally {
      if (prevProvider === undefined) delete process.env.EMBEDDING_PROVIDER;
      else process.env.EMBEDDING_PROVIDER = prevProvider;
      if (prevModel === undefined) delete process.env.GOOGLE_EMBEDDING_MODEL;
      else process.env.GOOGLE_EMBEDDING_MODEL = prevModel;
    }
  });
});

// ─── 3. Cosine similarity & vector-mismatch tests ─────────────────────────────
import {
  clearRetrievalCache,
  cosineSimilarity,
  retrieveRelevantChunks,
} from "../../services/rag/retrieval.service.js";

describe("cosineSimilarity", () => {

  test("identical vectors score 1.0", () => {
    const v = [1, 0, 0];
    assert.ok(Math.abs(cosineSimilarity(v, v) - 1.0) < 1e-9);
  });

  test("orthogonal vectors score 0", () => {
    assert.ok(Math.abs(cosineSimilarity([1, 0], [0, 1])) < 1e-9);
  });

  test("opposite vectors score -1.0", () => {
    assert.ok(Math.abs(cosineSimilarity([1, 0], [-1, 0]) - (-1)) < 1e-9);
  });

  test("returns 0 for zero-length vectors", () => {
    assert.equal(cosineSimilarity([], []), 0);
  });

  test("identical text produces cosine score of 1.0 with mock embeddings", () => {
    const phrase = "fundamental rights India constitution";
    const v = mockEmbed(phrase);
    const score = cosineSimilarity(v, v);
    assert.ok(Math.abs(score - 1.0) < 1e-9, `expected score ~1.0 but got ${score}`);
  });

  test("throws on vector dimension mismatch instead of returning 0", () => {
    assert.throws(
      () => cosineSimilarity([1, 0, 0], [1, 0]),
      /dimension mismatch/i
    );
  });
});

// ─── 4. Chatbot controller context construction tests ─────────────────────────
import { buildContext, chatWithAI } from "../../modules/chatbot/chatbot.controller.js";

describe("chatbot controller — context building logic", () => {

  test("returns null contextBlock for empty chunk list", () => {
    const { contextBlock, citations } = buildContext([]);
    assert.equal(contextBlock, null);
    assert.deepEqual(citations, []);
  });

  test("builds context with citation data", () => {
    const chunks = [
      {
        text: "India, that is Bharat, shall be a Union of States.",
        citation: { raw: "Part I, Article 1", part: "I", article: "1", clause: null, schedule: null },
        sourceName: "Constitution of India (English)",
      },
    ];
    const { contextBlock, citations } = buildContext(chunks);
    assert.ok(contextBlock.includes("Part I, Article 1"));
    assert.ok(contextBlock.includes("Union of States"));
    assert.equal(citations[0].article, "1");
  });

  test("respects MAX_CONTEXT_CHARS cap", () => {
    const bigChunk = { text: "X".repeat(2000), citation: { raw: "Part I" }, sourceName: "S" };
    const { contextBlock } = buildContext([bigChunk, bigChunk]);
    assert.ok(contextBlock.length < 2 * 2000 + 200);
  });

  test("does not discard subsequent eligible chunks when first chunk is oversized", () => {
    const oversizedFirst = {
      text: "O".repeat(3500),
      citation: { raw: "Part III, Article 19", part: "III", article: "19", clause: null, schedule: null },
      sourceName: "Constitution of India (English)",
    };
    const eligibleSecond = {
      text: "No person shall be deprived of his life or personal liberty except according to procedure established by law.",
      citation: { raw: "Part III, Article 21", part: "III", article: "21", clause: null, schedule: null },
      sourceName: "Constitution of India (English)",
    };
    const eligibleThird = {
      text: "The State shall provide free and compulsory education to all children.",
      citation: { raw: "Part III, Article 21A", part: "III", article: "21A", clause: null, schedule: null },
      sourceName: "Constitution of India (English)",
    };

    const { contextBlock, citations } = buildContext([
      oversizedFirst,
      eligibleSecond,
      eligibleThird,
    ]);

    assert.ok(contextBlock, "expected non-null contextBlock");
    assert.equal(citations.length, 2);
    assert.deepEqual(
      citations.map((c) => c.article),
      ["21", "21A"]
    );
    assert.ok(contextBlock.includes("deprived of his life or personal liberty"));
    assert.ok(contextBlock.includes("free and compulsory education"));
  });

  test("truncates top-ranked chunk if every retrieved chunk exceeds MAX_CONTEXT_CHARS", () => {
    const oversizedOnly = {
      text: "A".repeat(4500),
      citation: { raw: "Part III, Article 22", part: "III", article: "22", clause: null, schedule: null },
      sourceName: "Constitution of India (English)",
    };
    const { contextBlock, citations } = buildContext([oversizedOnly]);
    assert.ok(contextBlock);
    assert.equal(citations.length, 1);
    assert.equal(citations[0].excerpt.length, 3000);
  });

  test("citation shape has expected keys", () => {
    const chunks = [
      {
        text: "Citizens of India.",
        citation: { raw: "Part II, Article 5", part: "II", article: "5", clause: null, schedule: null },
        sourceName: "Constitution of India (English)",
      },
    ];
    const { citations } = buildContext(chunks);
    assert.ok("raw"        in citations[0]);
    assert.ok("part"       in citations[0]);
    assert.ok("article"    in citations[0]);
    assert.ok("clause"     in citations[0]);
    assert.ok("schedule"   in citations[0]);
    assert.ok("sourceName" in citations[0]);
    assert.ok("excerpt"    in citations[0]);
  });

  test("chunk HARD_MAX_CHARS stays within chatbot MAX_CONTEXT_CHARS without silent omission", () => {
    assert.ok(HARD_MAX_CHARS <= 3000, "HARD_MAX_CHARS must not exceed chatbot MAX_CONTEXT_CHARS (3000)");
    const maxChunk = {
      text: "Word ".repeat(Math.floor(HARD_MAX_CHARS / 5)).trim().slice(0, HARD_MAX_CHARS),
      citation: { raw: "Part V, Article 116", part: "V", article: "116", clause: null, schedule: null },
      sourceName: "Constitution of India (English)",
    };
    const { contextBlock, citations } = buildContext([maxChunk]);
    assert.ok(contextBlock);
    assert.equal(citations.length, 1);
    assert.equal(citations[0].excerpt.length, maxChunk.text.length);
  });
});

// ─── 5. Retrieval cache, mismatch rejection, approval gate & refusal tests ────
import RagSource from "../../models/rag/RagSource.model.js";
import RagChunk from "../../models/rag/RagChunk.model.js";
import { approveSource, getSourceStatus } from "../../services/rag/approval.service.js";

describe("Atlas Vector Search retrieval, compatibility checks, approval gate, and refusal", () => {

  test("retrieveRelevantChunks queries rag_chunks_vector with approved RagSource IDs, flagged=false, and 3072-dim queryVector", async (t) => {
    clearRetrievalCache();
    const prevProvider = process.env.EMBEDDING_PROVIDER;
    process.env.EMBEDDING_PROVIDER = "mock";

    let capturedSourceFilter = null;
    let capturedPipeline = null;

    t.mock.method(RagSource, "find", (filter) => {
      capturedSourceFilter = filter;
      return {
        lean: async () => [{
          _id: "src1",
          name: "Constitution of India (English)",
          embeddingProvider: "mock",
          embeddingModel: "mock-char-3072",
          embeddingDimension: 3072,
        }],
      };
    });

    t.mock.method(RagChunk, "aggregate", async (pipeline) => {
      capturedPipeline = pipeline;
      return [{
        _id: "c1",
        sourceId: "src1",
        flagged: false,
        text: "India, that is Bharat, shall be a Union of States.",
        citation: { raw: "Part I, Article 1", part: "I", article: "1", clause: null, schedule: null },
        embeddingProvider: "mock",
        embeddingModel: "mock-char-3072",
        embeddingDimension: 3072,
        score: 0.92,
      }];
    });

    try {
      const results = await retrieveRelevantChunks("What is Article 1 Union of States?");
      assert.deepEqual(capturedSourceFilter, { approvalStatus: "approved" });

      assert.ok(Array.isArray(capturedPipeline) && capturedPipeline.length >= 2);
      const vs = capturedPipeline[0].$vectorSearch;
      assert.ok(vs, "first aggregation stage must be $vectorSearch");
      assert.equal(vs.index, "rag_chunks_vector");
      assert.equal(vs.path, "embedding");
      assert.equal(vs.queryVector.length, 3072);
      assert.ok(vs.numCandidates >= vs.limit);
      assert.deepEqual(vs.filter, {
        sourceId: { $in: ["src1"] },
        flagged: false,
      });

      const proj = capturedPipeline[1].$project;
      assert.deepEqual(proj.score, { $meta: "vectorSearchScore" });

      assert.deepEqual(results, [{
        text: "India, that is Bharat, shall be a Union of States.",
        citation: { raw: "Part I, Article 1", part: "I", article: "1", clause: null, schedule: null },
        sourceName: "Constitution of India (English)",
        score: 0.92,
      }]);
    } finally {
      clearRetrievalCache();
      if (prevProvider === undefined) delete process.env.EMBEDDING_PROVIDER;
      else process.env.EMBEDDING_PROVIDER = prevProvider;
    }
  });

  test("queries live Atlas Vector Search on each request so rebuilt or re-embedded chunks take effect immediately", async (t) => {
    clearRetrievalCache();
    const prevProvider = process.env.EMBEDDING_PROVIDER;
    process.env.EMBEDDING_PROVIDER = "mock";

    const fixedSource = [{
      _id: "src1",
      name: "Constitution of India (English)",
      embeddingProvider: "mock",
      embeddingModel: "mock-char-3072",
      embeddingDimension: 3072,
    }];

    let dbChunks = [
      {
        _id: "chunk-v1",
        sourceId: "src1",
        flagged: false,
        text: "Original passage before rebuild",
        citation: { raw: "Part I, Article 1" },
        embeddingProvider: "mock",
        embeddingModel: "mock-char-3072",
        embeddingDimension: 3072,
        score: 0.88,
      },
    ];
    let aggregateCalls = 0;

    t.mock.method(RagSource, "find", () => ({
      lean: async () => fixedSource,
    }));

    t.mock.method(RagChunk, "aggregate", async () => {
      aggregateCalls++;
      return dbChunks;
    });

    try {
      const r1 = await retrieveRelevantChunks("Query matching original");
      assert.equal(r1.length, 1);
      assert.equal(r1[0].text, "Original passage before rebuild");
      assert.equal(aggregateCalls, 1);

      dbChunks = [
        {
          _id: "chunk-v2",
          sourceId: "src1",
          flagged: false,
          text: "Rebuilt passage after 02_chunk",
          citation: { raw: "Part I, Article 1" },
          embeddingProvider: "mock",
          embeddingModel: "mock-char-3072",
          embeddingDimension: 3072,
          score: 0.91,
        },
      ];
      const r2 = await retrieveRelevantChunks("Query matching rebuilt");
      assert.equal(r2.length, 1);
      assert.equal(r2[0].text, "Rebuilt passage after 02_chunk");
      assert.equal(aggregateCalls, 2);
    } finally {
      clearRetrievalCache();
      if (prevProvider === undefined) delete process.env.EMBEDDING_PROVIDER;
      else process.env.EMBEDDING_PROVIDER = prevProvider;
    }
  });

  test("rejects stored chunks with mismatched embedding provider, model, or vector dimension", async (t) => {
    const prevProvider = process.env.EMBEDDING_PROVIDER;
    process.env.EMBEDDING_PROVIDER = "mock";

    const fixedSource = [{
      _id: "src1",
      name: "Constitution of India (English)",
    }];

    let currentChunks = [];
    t.mock.method(RagSource, "find", () => ({ lean: async () => fixedSource }));
    t.mock.method(RagChunk, "aggregate", async () => currentChunks);

    try {
      // Case A: vector dimension mismatch (e.g., 768-dim stored vs 3072-dim query)
      currentChunks = [{
        _id: "c-dim",
        sourceId: "src1",
        flagged: false,
        text: "Legacy 768-dim passage",
        citation: { raw: "Part III, Article 14" },
        embedding: new Array(768).fill(0.1),
        embeddingDimension: 768,
        score: 0.9,
      }];
      await assert.rejects(
        () => retrieveRelevantChunks("equality before law"),
        /dimension mismatch/i
      );

      // Case B: embedding provider mismatch
      currentChunks = [{
        _id: "c-prov",
        sourceId: "src1",
        flagged: false,
        text: "Google-embedded passage queried under mock provider",
        citation: { raw: "Part III, Article 14" },
        embeddingProvider: "google",
        embeddingModel: "gemini-embedding-001",
        embeddingDimension: 3072,
        score: 0.9,
      }];
      await assert.rejects(
        () => retrieveRelevantChunks("equality before law"),
        /provider mismatch/i
      );

      // Case C: embedding model mismatch
      currentChunks = [{
        _id: "c-model",
        sourceId: "src1",
        flagged: false,
        text: "Old model passage",
        citation: { raw: "Part III, Article 14" },
        embeddingProvider: "mock",
        embeddingModel: "old-mock-v0",
        embeddingDimension: 3072,
        score: 0.9,
      }];
      await assert.rejects(
        () => retrieveRelevantChunks("equality before law"),
        /model mismatch/i
      );
    } finally {
      clearRetrievalCache();
      if (prevProvider === undefined) delete process.env.EMBEDDING_PROVIDER;
      else process.env.EMBEDDING_PROVIDER = prevProvider;
    }
  });

  test("enforces MIN_SCORE threshold, descending order, and approved/unflagged defense-in-depth filtering", async (t) => {
    const prevProvider = process.env.EMBEDDING_PROVIDER;
    process.env.EMBEDDING_PROVIDER = "mock";

    t.mock.method(RagSource, "find", () => ({
      lean: async () => [{ _id: "src1", name: "Constitution of India (English)" }],
    }));

    t.mock.method(RagChunk, "aggregate", async () => [
      {
        _id: "low",
        sourceId: "src1",
        flagged: false,
        text: "Low-score noise chunk.",
        citation: { raw: "Part I, Article 2" },
        score: 0.42,
      },
      {
        _id: "flagged-leak",
        sourceId: "src1",
        flagged: true,
        text: "Flagged passage must never be returned.",
        citation: { raw: "Part III, Article 14" },
        score: 0.99,
      },
      {
        _id: "unapproved-src",
        sourceId: "src-unapproved",
        flagged: false,
        text: "Unapproved source passage must never be returned.",
        citation: { raw: "Part III, Article 15" },
        score: 0.98,
      },
      {
        _id: "good-2",
        sourceId: "src1",
        flagged: false,
        text: "Article 19 freedom of speech.",
        citation: { raw: "Part III, Article 19" },
        score: 0.74,
      },
      {
        _id: "good-1",
        sourceId: "src1",
        flagged: false,
        text: "Article 21 protection of life.",
        citation: { raw: "Part III, Article 21" },
        score: 0.91,
      },
    ]);

    try {
      const results = await retrieveRelevantChunks("fundamental rights");
      assert.equal(results.length, 2);
      assert.deepEqual(
        results.map((r) => [r.citation.raw, r.score]),
        [
          ["Part III, Article 21", 0.91],
          ["Part III, Article 19", 0.74],
        ]
      );
    } finally {
      if (prevProvider === undefined) delete process.env.EMBEDDING_PROVIDER;
      else process.env.EMBEDDING_PROVIDER = prevProvider;
    }
  });

  test("preserves 3,072-dim Gemini getEmbedding(query) call when running Atlas Vector Search", async (t) => {
    const prevProvider = process.env.EMBEDDING_PROVIDER;
    const prevKey = process.env.GOOGLE_AI_API_KEY;
    const prevModel = process.env.GOOGLE_EMBEDDING_MODEL;
    process.env.EMBEDDING_PROVIDER = "google";
    process.env.GOOGLE_AI_API_KEY = "test-google-key";
    delete process.env.GOOGLE_EMBEDDING_MODEL;

    const fakeGeminiVec = new Array(3072).fill(0.01);
    let capturedFetchUrl = null;
    let capturedVectorLength = null;

    t.mock.method(globalThis, "fetch", async (url) => {
      capturedFetchUrl = String(url);
      return new Response(
        JSON.stringify({ embedding: { values: fakeGeminiVec } }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });

    t.mock.method(RagSource, "find", () => ({
      lean: async () => [{
        _id: "src1",
        name: "Constitution of India (English)",
        embeddingProvider: "google",
        embeddingModel: "gemini-embedding-001",
        embeddingDimension: 3072,
      }],
    }));

    t.mock.method(RagChunk, "aggregate", async (pipeline) => {
      capturedVectorLength = pipeline[0].$vectorSearch.queryVector.length;
      return [{
        _id: "art21",
        sourceId: "src1",
        flagged: false,
        text: "Protection of life and personal liberty.",
        citation: { raw: "Part III, Article 21" },
        embeddingProvider: "google",
        embeddingModel: "gemini-embedding-001",
        embeddingDimension: 3072,
        score: 0.89,
      }];
    });

    try {
      const results = await retrieveRelevantChunks("What is right to life?");
      assert.match(capturedFetchUrl, /gemini-embedding-001:embedContent/);
      assert.equal(capturedVectorLength, 3072);
      assert.equal(results.length, 1);
      assert.equal(results[0].score, 0.89);
    } finally {
      if (prevProvider === undefined) delete process.env.EMBEDDING_PROVIDER;
      else process.env.EMBEDDING_PROVIDER = prevProvider;
      if (prevKey === undefined) delete process.env.GOOGLE_AI_API_KEY;
      else process.env.GOOGLE_AI_API_KEY = prevKey;
      if (prevModel === undefined) delete process.env.GOOGLE_EMBEDDING_MODEL;
      else process.env.GOOGLE_EMBEDDING_MODEL = prevModel;
    }
  });

  test("blocks approval and marks source unready when eligible chunks lack embeddings", async (t) => {
    const sourceDoc = {
      _id: "src-pending",
      name: "Constitution of India (English)",
      approvalStatus: "pending",
      pdfChecksum: "pdf-hash",
      textChecksum: "text-hash",
      notes: "Unverified local copy",
    };

    t.mock.method(RagSource, "findOne", async () => sourceDoc);
    const updateMock = t.mock.method(RagSource, "updateOne", async () => {
      throw new Error("RagSource.updateOne must not be called when chunks lack embeddings");
    });

    // 10 total chunks: 2 flagged, 8 eligible, 3 unembedded -> blocked!
    t.mock.method(RagChunk, "countDocuments", async (filter) => {
      if (filter.flagged === true) return 2;
      if (filter.$or) return 3;
      if (filter.flagged === false) return 8;
      return 10;
    });

    const status = await getSourceStatus("Constitution of India (English)");
    assert.equal(status.eligibleChunks, 8);
    assert.equal(status.embeddedChunks, 5);
    assert.equal(status.unembeddedChunks, 3);
    assert.equal(status.readyForApproval, false);
    assert.equal(status.readyForSearch, false);

    await assert.rejects(
      () => approveSource("Constitution of India (English)", { reviewer: "Reviewer" }),
      /3 of 8 eligible chunk\(s\) lack embeddings/i
    );
    assert.equal(updateMock.mock.callCount(), 0);
  });

  test("blocks approval when zero eligible chunks exist", async (t) => {
    t.mock.method(RagSource, "findOne", async () => ({
      _id: "src-empty",
      name: "Constitution of India (English)",
      approvalStatus: "pending",
    }));
    const updateMock = t.mock.method(RagSource, "updateOne", async () => {
      throw new Error("RagSource.updateOne must not be called");
    });
    t.mock.method(RagChunk, "countDocuments", async () => 0);

    await assert.rejects(
      () => approveSource("Constitution of India (English)", { reviewer: "Reviewer" }),
      /no eligible \(unflagged\) chunks exist/i
    );
    assert.equal(updateMock.mock.callCount(), 0);
  });

  test("allows approval only once all eligible chunks have embeddings", async (t) => {
    const sourceDoc = {
      _id: "src-ready",
      name: "Constitution of India (English)",
      approvalStatus: "pending",
      notes: "Inspected",
    };
    let capturedUpdate = null;

    t.mock.method(RagSource, "findOne", async () => sourceDoc);
    t.mock.method(RagSource, "updateOne", async (_filter, update) => {
      capturedUpdate = update;
      return { modifiedCount: 1 };
    });
    t.mock.method(RagChunk, "countDocuments", async (filter) => {
      if (filter.$or) return 0; // 0 unembedded
      if (filter.flagged === false) return 12;
      return 12;
    });

    const res = await approveSource("Constitution of India (English)", {
      reviewer: "Legal Reviewer",
    });
    assert.equal(res.eligibleChunks, 12);
    assert.equal(capturedUpdate.approvalStatus, "approved");
    assert.equal(capturedUpdate.approvedBy, "Legal Reviewer");
  });

  test("retrieveRelevantChunks returns empty array when no sources are approved", async (t) => {
    clearRetrievalCache();
    t.mock.method(RagSource, "find", () => ({ lean: async () => [] }));
    const results = await retrieveRelevantChunks("What is Article 21?");
    assert.deepEqual(results, []);
  });

  test("chatWithAI returns insufficient-material response when no approved passages exist", async (t) => {
    clearRetrievalCache();
    const prevGroqKey = process.env.GROQ_API_KEY;
    process.env.GROQ_API_KEY = "test-groq-key";

    t.mock.method(globalThis, "fetch", async () =>
      new Response(
        JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                parts: [{ type: "constitution_question", text: "What does Article 21 say?" }],
              }),
            },
          }],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );
    t.mock.method(RagSource, "find", () => ({ lean: async () => [] }));

    const req = { body: { message: "What does Article 21 say?" } };
    let statusCode = null;
    let payload = null;
    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(body) {
        payload = body;
        return this;
      },
    };

    try {
      await chatWithAI(req, res);
      assert.equal(statusCode, 200);
      assert.equal(payload.success, true);
      assert.equal(payload.ragStatus, "no_passages");
      assert.deepEqual(payload.citations, []);
      assert.match(payload.reply, /couldn't find relevant passages/i);
    } finally {
      if (prevGroqKey === undefined) delete process.env.GROQ_API_KEY;
      else process.env.GROQ_API_KEY = prevGroqKey;
    }
  });

  test("chatWithAI rejects oversized message requests", async () => {
    const req = { body: { message: "A".repeat(2001) } };
    let statusCode = null;
    let payload = null;
    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(body) {
        payload = body;
        return this;
      },
    };

    await chatWithAI(req, res);
    assert.equal(statusCode, 400);
    assert.equal(payload.success, false);
  });
});

// ─── 6. Flagged passage CSV review export tests ───────────────────────────────
import {
  escapeCsvCell,
  buildFlaggedReviewCsv,
  generateFlaggedReviewCsvForSource,
} from "../../services/rag/reviewExport.service.js";

describe("flagged passage review export", () => {

  test("escapeCsvCell quotes commas, quotes, and newlines without altering text", () => {
    assert.equal(escapeCsvCell('Hello, "World"\nLine 2'), '"Hello, ""World""\nLine 2"');
    assert.equal(escapeCsvCell("plain"), "plain");
    assert.equal(escapeCsvCell(null), "");
  });

  test("buildFlaggedReviewCsv includes number, citation label, flag reason, and exact text", () => {
    const csv = buildFlaggedReviewCsv([
      {
        chunkIndex: 12,
        citation: {
          raw: "Part III, Article 19, cl. (1)",
          part: "III",
          article: "19",
          clause: "1",
          schedule: null,
        },
        flagReason: "Passage too short — possible extraction artefact.",
        text: '19. "Freedom",\nline 2',
      },
    ]);

    assert.ok(csv.startsWith("\uFEFF"), "expected UTF-8 BOM");
    assert.ok(csv.includes("Passage Number,Part / Article / Schedule Label,Part,Article,Clause,Schedule,Flag Reason,Exact Extracted Text"));
    assert.ok(csv.includes('12,"Part III, Article 19, cl. (1)",III,19,1,,Passage too short — possible extraction artefact.,"19. ""Freedom"",\nline 2"'));
  });

  test("generateFlaggedReviewCsvForSource queries only flagged chunks and performs no writes", async (t) => {
    let capturedFilter = null;

    t.mock.method(RagSource, "findOne", () => ({
      lean: async () => ({ _id: "src-1" }),
    }));

    t.mock.method(RagChunk, "find", (filter) => {
      capturedFilter = filter;
      return {
        sort: () => ({
          lean: async () => [
            {
              chunkIndex: 2,
              citation: { raw: "Part I", part: "I", article: null, clause: null, schedule: null },
              flagReason: "Passage too short — possible extraction artefact.",
              text: "PART I",
            },
            {
              chunkIndex: 99,
              citation: { raw: "SEVENTH Schedule", part: null, article: null, clause: null, schedule: "SEVENTH" },
              flagReason: "Passage contains unreadable characters — needs human review.",
              text: "List I ░░░",
            },
          ],
        }),
      };
    });

    const sourceUpdate = t.mock.method(RagSource, "updateOne", () => {
      throw new Error("RagSource.updateOne must not be called");
    });
    const chunkUpdate = t.mock.method(RagChunk, "updateMany", () => {
      throw new Error("RagChunk.updateMany must not be called");
    });

    const result = await generateFlaggedReviewCsvForSource("Constitution of India (English)");
    assert.deepEqual(capturedFilter, { sourceId: "src-1", flagged: true });
    assert.equal(result.count, 2);
    assert.ok(result.csv.includes("2,Part I,I,,,,Passage too short — possible extraction artefact.,PART I"));
    assert.ok(result.csv.includes("99,SEVENTH Schedule,,,,SEVENTH,Passage contains unreadable characters — needs human review.,List I ░░░"));
    assert.equal(sourceUpdate.mock.callCount(), 0);
    assert.equal(chunkUpdate.mock.callCount(), 0);
  });
});
