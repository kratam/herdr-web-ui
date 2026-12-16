import { describe, expect, it } from "bun:test";
import type { GgAssessment, GgOverview, GgTask } from "../../../../packages/protocol/gg-overview.ts";
import { buildAttentionBoard, reasonLabels } from "./ggAttentionBoard.ts";

const NOW = Date.parse("2026-10-27T12:00:00.000Z");
const MIGRATION = "migration_import_no_execution_approval";
const task = (id: string, extra: Partial<GgTask> = {}): GgTask => ({ id, title: "Munka " + id, state: "planned", story: "IT-1", url: null, repositories: ["GuestGuru/gg3-app"], reason: MIGRATION, updated_at: "2026-10-19T10:00:00.000Z", priority: 0, ...extra });
const prepared = (extra: Partial<GgAssessment> = {}): GgAssessment => ({ preparation: "prepared", freshness: "current", assessed_at: "2026-10-23T10:00:00.000Z", risk: { score: 4, explanation: "x" }, summary: "Helyzet", recommendation: "Javaslat", rationale: "Indok", missing_information: [], ...extra });
const feed = (tasks: GgTask[], extra: Partial<GgOverview> = {}): GgOverview => ({ tasks, decisions: [], repositories: [], source: { observed_at: null, error: null }, ...extra });
const assessments = (tasks: Record<string, GgAssessment>, stories: Record<string, string> = {}) => ({ tasks, decisions: {}, stories, observed_at: null, error: null });

describe("Áttekintés-besorolás", () => {
  it("a GG3-indulásig parkolt ügyet a Parkolt csoportba teszi, feloldási feltétellel", () => {
    const board = buildAttentionBoard(feed([task("a", { reason: MIGRATION + ",after_gg3_launch" })]), NOW);
    expect(board.parked).toHaveLength(1);
    expect(board.parked[0]?.next).toBe("Parkol, amíg: a GG3-indulás után");
    expect(board.soon).toHaveLength(0);
  });
  it("a later nem parkolás: a hamarosan sorba kerül", () => {
    const board = buildAttentionBoard(feed([task("a", { reason: MIGRATION + ",later" })]), NOW);
    expect(board.parked).toHaveLength(0);
    expect(board.soon[0]?.meta).toContain("sor végén");
  });
  it("az On Hold projekt ügyét parkoltnak veszi", () => {
    expect(buildAttentionBoard(feed([task("a", { reason: MIGRATION + ",project_on_hold" })]), NOW).parked[0]?.next).toBe("Parkol, amíg: a projekt On Hold");
  });
  it("a nyitott külső függőség parkolás, és nyers okkód nem jelenik meg", () => {
    const row = buildAttentionBoard(feed([task("a", { reason: MIGRATION + ",project_on_hold,external_dependency_unresolved" }), task("b", { story: "IT-2", reason: MIGRATION + ",external_dependency_unresolved" })]), NOW).parked;
    expect(row.map(item => item.next)).toEqual(["Parkol, amíg: a projekt On Hold", "Parkol, amíg: a külső függőség nyitott"]);
    expect(row.map(item => item.meta).join(" ")).not.toMatch(/_/);
  });
  it("a későbbre tett ügyet parkoltnak veszi, dátummal", () => {
    const board = buildAttentionBoard(feed([task("a", { snoozed_until: "2026-11-02T10:00:00.000Z" })]), NOW);
    expect(board.parked[0]?.next).toStartWith("Későbbre téve eddig:");
  });
  it("az elavult előkészítést nem mutatja aktuálisként", () => {
    const board = buildAttentionBoard(feed([task("a")], { assessments: assessments({ a: prepared({ freshness: "stale" }) }) }), NOW);
    expect(board.soon[0]?.meta).toStartWith("elavult előkészítés:");
    expect(board.decisions).toHaveLength(0);
  });
  it("a felmérés nélküli ügyet nem rejti el", () => {
    expect(buildAttentionBoard(feed([task("a")]), NOW).soon[0]?.meta).toBe("még nincs előkészítve");
  });
  it("az aktuális előkészítés dátumát mutatja, és a sor megkapja a felmérést", () => {
    const row = buildAttentionBoard(feed([task("a")], { assessments: assessments({ a: prepared() }) }), NOW).soon[0];
    expect(row?.meta).toStartWith("előkészítve:");
    expect(row?.assessment?.summary).toBe("Helyzet");
    expect(row?.age_days).toBe(4);
  });
  it("a késznek jelölt ügyet a Rendezendő csoportba teszi", () => {
    const board = buildAttentionBoard(feed([task("a")], { assessments: assessments({ a: prepared({ preparation: "completion_candidate" }) }) }), NOW);
    expect(board.cleanup).toHaveLength(1);
    expect(board.cleanup[0]?.next).toBe("az agent ellenőrzi a kész-feltételt, és lezárást javasol");
  });
  it("egy story taskjait egy sorba vonja, a story címével", () => {
    const tasks = Array.from({ length: 8 }, (_, index) => task("t" + index, { story: "IT-1843" }));
    const board = buildAttentionBoard(feed(tasks, { assessments: assessments({}, { "IT-1843": "Vendég journey page" }) }), NOW);
    expect(board.soon).toHaveLength(1);
    expect(board.soon[0]?.tasks).toHaveLength(8);
    expect(board.soon[0]?.title).toBe("Vendég journey page");
  });
  it("a story parkolt taskja nem rejti el a többit", () => {
    const board = buildAttentionBoard(feed([task("a", { reason: MIGRATION + ",after_gg3_launch" }), task("b"), task("c")]), NOW);
    expect(board.parked[0]?.tasks).toHaveLength(1);
    expect(board.soon[0]?.tasks).toHaveLength(2);
    expect(board.parked[0]?.title).toBe(board.soon[0]?.title);
  });
  it("a nyitott döntés storyja csomagot kap, a taskja nem kerül a futók közé", () => {
    const decision = { id: "d1", task_id: "w", text: "Mehet?", proposal: "Igen", url: null, risk: { score: 3, explanation: "y" }, story: "IT-1953" };
    const board = buildAttentionBoard(feed([task("w", { state: "waiting", story: "IT-1953" }), task("r", { state: "review", story: "IT-1937" })], { decisions: [decision] }), NOW);
    expect(board.decisions).toHaveLength(1);
    expect(board.decisions[0]?.story).toBe("IT-1953");
    expect(board.running.map(row => row.story)).toEqual(["IT-1937"]);
  });
  it("egy story több döntése a saját felmérését kapja, és a fejléc nem mutat közös kockázatot", () => {
    const decision = (id: string, task: string) => ({ id, task_id: task, text: "Kérdés " + id, proposal: null, url: null, risk: null, story: "IT-5" });
    const own = (summary: string, score: number) => prepared({ preparation: null, summary, risk: { score, explanation: summary } });
    const board = buildAttentionBoard(feed([task("w1", { state: "waiting", story: "IT-5" }), task("w2", { state: "waiting", story: "IT-5" })],
      { decisions: [decision("d1", "w1"), decision("d2", "w2")], assessments: { tasks: {}, decisions: { d1: own("első", 4), d2: own("második", 2) }, stories: {}, observed_at: null, error: null } }), NOW);
    expect(board.decisions).toHaveLength(1);
    expect(board.decisions[0]?.assessments).toEqual({ d1: own("első", 4), d2: own("második", 2) });
    expect(board.decisions[0]?.risk).toBeNull();
  });
  it("a hibás munka külön, prioritás szerint, olvasható okkal kerül a stuck sávba", () => {
    const board = buildAttentionBoard(feed([task("r", { state: "review", story: "IT-3" }), task("f1", { state: "failed", story: "IT-4", priority: 3, reason: MIGRATION }), task("f2", { state: "failed", story: "IT-1895", priority: 1, reason: "external_dependency_unresolved" })]), NOW);
    expect(board.stuck.map(row => row.story)).toEqual(["IT-1895", "IT-4"]);
    expect(board.stuck[0]?.next).toBe("hibás: nyitott külső függőség");
    expect(board.stuck[1]?.next).toBe("hibás, az ok nincs megadva");
    expect(board.running.map(row => row.story)).toEqual(["IT-3"]);
  });
  it("az okkódokat magyar címkére fordítja, az ismeretlent jelölve megtartja", () => {
    expect(reasonLabels(MIGRATION + ",project_on_hold,later,weird_code")).toEqual(["a projekt On Hold", "sor végén", "egyéb ok: weird_code"]);
    expect(reasonLabels(null)).toEqual([]);
  });
  it("prioritás szerint rendez, a 0 és a later hátra kerül", () => {
    const board = buildAttentionBoard(feed([task("x", { story: "IT-9", priority: 0 }), task("y", { story: "IT-8", priority: 2, reason: MIGRATION + ",later" }), task("z", { story: "IT-7", priority: 2 }), task("w", { story: "IT-6", priority: 1 })]), NOW);
    expect(board.soon.map(row => row.story)).toEqual(["IT-6", "IT-7", "IT-8", "IT-9"]);
  });
  it("a migrációs ok nem jelenik meg szövegként", () => {
    const board = buildAttentionBoard(feed([task("a"), task("b", { story: "IT-2", state: "failed", reason: MIGRATION })]), NOW);
    const texts = [...board.soon, ...board.running, ...board.stuck].flatMap(row => [row.next, row.meta]);
    expect(texts.join(" ")).not.toContain(MIGRATION);
  });
});

describe("Áttekintés forrás-ellenőrzéssel (2. fázis)", () => {
  const checks = (source_checks: unknown) => ({ ...assessments({}), source_checks } as never);
  it("a forrásból parkolt story a Parkolt csoportba kerül, a blokkoló nevével", () => {
    const board = buildAttentionBoard(feed([task("a")], { assessments: checks({ brief_changed: {}, parked: { "IT-1": { reason: "blocked_by:IT-9", blockers: [{ identifier: "IT-9", title: "Előfeltétel" }] } } }) }), NOW);
    expect(board.parked[0]?.next).toBe("Parkol, amíg: lezárul: IT-9 Előfeltétel");
    expect(board.soon).toHaveLength(0);
  });
  it("a parking címke és a mérföldkő olvasható okot kap", () => {
    const label = (reason: string) => buildAttentionBoard(feed([task("a")], { assessments: checks({ brief_changed: {}, parked: { "IT-1": { reason, blockers: [] } } }) }), NOW).parked[0]?.next;
    expect(label("parking")).toBe("Parkol: kézzel parkoltatva (parking címke)");
    expect(label("after:gg3-launch")).toBe("Parkol, amíg: a(z) gg3-launch mérföldkő teljesül");
    expect(label("on_hold")).toBe("Parkol, amíg: a projekt On Hold");
  });
  it("a döntési csomag jelzi, ha a döntés taskjának briefje azóta változott", () => {
    const decision = { id: "d1", task_id: "a", text: "Kérdés?", proposal: null, url: null, story: "IT-1" };
    const board = buildAttentionBoard(feed([task("a", { state: "waiting" })], { decisions: [decision], assessments: checks({ brief_changed: { a: { changed_at: "2026-10-26T15:18:24Z" } }, parked: {} }) }), NOW);
    expect(board.decisions[0]?.brief_changed).toEqual({ d1: "2026-10-26T15:18:24Z" });
  });
});
