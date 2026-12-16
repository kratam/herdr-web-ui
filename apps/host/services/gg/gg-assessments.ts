import type { GgAssessment, GgAssessmentContextSection, GgAssessmentFeed, GgPreservedAnswer, GgSourceChecks } from "../../../../packages/protocol/gg-overview.ts";
import { callGgTool, type GgToolCall } from "./gg-mcp.ts";

const FRESH_MS = 300_000;
const PAGE = 200;
const MAX_ITEMS = 5000;
const SOURCE_ERROR = "Az előkészítések most nem olvashatók. A feladatsor ettől még látszik.";
const record = (value: unknown): Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
const str = (value: unknown, max = 4000): string | null => typeof value === "string" && value.trim() !== "" ? value.trim().slice(0, max) : null;
const strings = (value: unknown, max = 500): string[] => Array.isArray(value) ? value.slice(0, 20).map(item => str(item, max)).filter((item): item is string => item !== null) : [];

function context(value: unknown): GgAssessmentContextSection[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const sections = value.slice(0, 20).flatMap(raw => {
    const row = record(raw), label = str(row.label, 200);
    // vegyes vagy hibás elem esetén az egész szakaszt eldobjuk, nem részletet mutatunk
    if (!label || !Array.isArray(row.items) || !row.items.every(item => typeof item === "string")) return [];
    return [{ label, items: strings(row.items, 1000) }];
  });
  return sections.length ? sections : undefined;
}

/** Egy v3 lista-elem felmérése; felmérés nélkül vagy ismeretlen frissességnél null. */
function assessment(raw: unknown): GgAssessment | null {
  const item = record(raw), source = record(item.assessment), attention = record(source.attention);
  if (item.freshness !== "current" && item.freshness !== "stale") return null;
  const summary = str(attention.summary), recommendation = str(attention.recommendation), rationale = str(attention.rationale);
  if (!summary || !recommendation || !rationale) return null;
  const risk = record(attention.risk);
  const result: GgAssessment = {
    preparation: str(source.preparation, 64), freshness: item.freshness, assessed_at: str(item.assessed_at, 64),
    risk: Number.isInteger(risk.score) && Number(risk.score) >= 1 && Number(risk.score) <= 5 ? { score: Number(risk.score), explanation: str(risk.explanation) ?? "" } : null,
    summary, recommendation, rationale, missing_information: strings(attention.missing_information),
  };
  for (const key of ["goal", "situation", "question", "after_yes", "if_no"] as const) {
    const value = str(attention[key]);
    if (value) result[key] = value;
  }
  const sections = context(attention.context);
  if (sections) result.context = sections;
  return result;
}

/** Explicit projekció: csak a felület által használt mezők jutnak a kliensre. */
export function projectAssessments(pages: { tasks: unknown[]; decisions: unknown[]; packages: unknown[] }): Omit<GgAssessmentFeed, "observed_at" | "error"> {
  const byId = (items: unknown[]) => {
    const out: Record<string, GgAssessment> = {};
    for (const raw of items) {
      const id = str(record(raw).id, 64), value = assessment(raw);
      if (id && value) out[id] = value;
    }
    return out;
  };
  const stories: Record<string, string> = {};
  for (const raw of pages.packages) {
    const row = record(raw), story = str(row.story_identifier, 64), title = str(row.title, 500);
    if (story && /^[A-Z][A-Z0-9]*-\d+$/.test(story) && title) stories[story] = title;
  }
  // az elavult briefre adott, a core által megőrzött válaszok (outcome=stale) döntésenként
  const preserved: Record<string, GgPreservedAnswer[]> = {};
  for (const raw of pages.decisions) {
    const row = record(raw), id = str(row.id, 64);
    if (!id || !Array.isArray(row.responses)) continue;
    const answers = row.responses.slice(0, 20).map(record).filter(item => item.outcome === "stale")
      .flatMap(item => { const text = str(item.raw_owner_text, 4000); return text ? [{ raw_text: text, recorded_at: str(item.source_created_at, 64) }] : []; });
    if (answers.length) preserved[id] = answers;
  }
  return { tasks: byId(pages.tasks), decisions: byId(pages.decisions), stories, preserved };
}

const STORY = /^[A-Z][A-Z0-9]*-\d+$/;
/** Az intake forrás-ellenőrzése; nem friss (healthy:false) vagy hibás válasznál null, régi adat alapján nem jelölünk. */
export function projectSourceChecks(page: unknown): GgSourceChecks | null {
  const source = record(page);
  if (source.healthy !== true || !Array.isArray(source.items)) return null;
  const result: GgSourceChecks = { brief_changed: {}, parked: {} };
  for (const raw of source.items) {
    const item = record(raw);
    if (item.kind === "core_brief_changed") {
      const task = str(item.task_id, 64);
      if (task) result.brief_changed[task] = { changed_at: str(item.github_updated_at, 64) };
    } else if (item.kind === "core_source_parked") {
      const story = str(item.story_identifier, 64), reason = str(item.reason, 200);
      if (!story || !STORY.test(story) || !reason) continue;
      const blockers = (Array.isArray(item.blockers) ? item.blockers.slice(0, 10) : []).map(record)
        .flatMap(blocker => { const id = str(blocker.identifier, 64); return id && STORY.test(id) ? [{ identifier: id, title: str(blocker.title, 300) }] : []; });
      result.parked[story] = { reason, blockers };
    }
  }
  return result;
}

/** Egy intake-fajta minden tétele; a health a legutóbbi oldalé. */
async function readIntake(call: GgToolCall, kind: string): Promise<{ healthy: boolean; items: unknown[] }> {
  const items: unknown[] = [];
  for (;;) {
    const page = record(await call("autoagent_intake", { kind, limit: PAGE, offset: items.length }));
    if (!Array.isArray(page.items) || !Number.isInteger(page.total)) throw Error("invalid_intake");
    if (Number(page.total) > MAX_ITEMS) throw Error("intake_too_large");
    items.push(...page.items);
    if (page.healthy !== true) return { healthy: false, items: [] };
    if (items.length >= Number(page.total)) return { healthy: true, items };
    if (page.items.length === 0) throw Error("intake_incomplete");
  }
}

async function readAll(call: GgToolCall, name: string, args: Record<string, unknown>): Promise<unknown[]> {
  const items: unknown[] = [];
  // a ténylegesen kapott elemszámmal lépünk, így a rövid oldal után sem ugrunk át elemet
  for (;;) {
    const page = record(await call(name, { ...args, limit: PAGE, offset: items.length }));
    if (!Array.isArray(page.items) || !Number.isInteger(page.total)) throw Error("invalid_assessments");
    if (Number(page.total) > MAX_ITEMS) throw Error("assessments_too_large");
    items.push(...page.items);
    if (items.length >= Number(page.total)) return items;
    // a teljes szám előtti üres oldal hiányos forrás: hiba, nem csendes csonkolás
    if (page.items.length === 0) throw Error("assessments_incomplete");
  }
}

/** A felmérés lassabban változik a feedánál: külön, ritkább olvasás a meglévő személyes proxyn át. */
export class GgAssessmentService {
  private cached: GgAssessmentFeed = { tasks: {}, decisions: {}, stories: {}, observed_at: null, error: SOURCE_ERROR };
  private nextRead = 0;
  private inFlight: Promise<GgAssessmentFeed> | null = null;
  constructor(private readonly options: { call?: GgToolCall; now?: () => number } = {}) {}
  last(): GgAssessmentFeed { return this.cached; }
  read(): Promise<GgAssessmentFeed> {
    const now = (this.options.now ?? Date.now)();
    if (this.inFlight) return this.inFlight;
    if (now < this.nextRead) return Promise.resolve(this.cached);
    const call = this.options.call ?? callGgTool;
    this.inFlight = (async () => {
      try {
        const [tasks, decisions, packages] = [
          await readAll(call, "autoagent_tasks", { version: 3, state: "planned" }),
          await readAll(call, "autoagent_decisions", { version: 3, state: "pending" }),
          await readAll(call, "autoagent_work_packages", { version: 3, state: "active" }),
        ];
        // a forrás-ellenőrzés hiánya nem rontja el a felmérést: csak a jelölések maradnak el
        let checks: GgSourceChecks | null = null;
        try {
          const changed = await readIntake(call, "core_brief_changed"), parked = await readIntake(call, "core_source_parked");
          checks = changed.healthy && parked.healthy ? projectSourceChecks({ healthy: true, items: [...changed.items, ...parked.items] }) : null;
        } catch { checks = null; }
        this.cached = { ...projectAssessments({ tasks, decisions, packages }), source_checks: checks, observed_at: new Date((this.options.now ?? Date.now)()).toISOString(), error: null };
      } catch { this.cached = { ...this.cached, error: SOURCE_ERROR }; }
      this.nextRead = (this.options.now ?? Date.now)() + FRESH_MS;
      return this.cached;
    })().finally(() => { this.inFlight = null; });
    return this.inFlight;
  }
}
