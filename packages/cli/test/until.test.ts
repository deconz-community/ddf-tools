import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import { parseUntil, pathKnown, untilMet } from "../src/generator/until.js";

/** Whether `event` meets every expression. */
function meets(event: unknown, ...expressions: string[]) {
  return untilMet(expressions.map(parseUntil), event);
}

const press = { t: "event", e: "changed", r: "sensors", id: "5", state: { buttonevent: 1002 } };

describe("--until conditions", () => {
  it("compares a field reached by a dotted path", () => {
    expect(meets(press, "state.buttonevent=1002")).toBe(true);
    expect(meets(press, "state.buttonevent=2002")).toBe(false);
  });

  it('types the value as written, and never matches a field of another type, but id=5 is "id":"5"', () => {
    expect(meets({ id: "5" }, "id=5")).toBe(true);
    expect(meets({ id: "5" }, "id=5.0")).toBe(false);
    expect(meets({ id: "5" }, "id=6|5")).toBe(true);
    expect(meets({ id: 5 }, "id=5")).toBe(true);
    expect(meets({ id: 5 }, "id=5.0")).toBe(true);
    expect(meets({ id: 5 }, "id=five")).toBe(false);
    expect(meets({ name: "five" }, "name=five")).toBe(true);
    expect(meets({ on: true }, "on=true")).toBe(true);
    expect(meets({ on: "true" }, "on=true")).toBe(false);
    expect(meets({ on: true }, "on=1")).toBe(false);
    expect(meets({ x: null }, "x=null")).toBe(true);
    expect(meets({ x: "null" }, "x=null")).toBe(false);
    expect(meets({ x: 0 }, "x=null")).toBe(false);
    expect(meets({ x: { a: 1 } }, 'x={"a":1}')).toBe(false);
    expect(meets({ id: "5" }, "id!=5")).toBe(false);
    expect(meets({ id: "5" }, "id!=6")).toBe(true);
    expect(meets({ id: "5" }, "id>4")).toBe(false);
  });

  it("supports !=, <, <=, > and >=", () => {
    const event = { state: { temperature: 2150, mode: "heat" } };
    expect(meets(event, "state.mode!=off")).toBe(true);
    expect(meets(event, "state.mode!=heat")).toBe(false);
    expect(meets(event, "state.temperature<2200")).toBe(true);
    expect(meets(event, "state.temperature<2150")).toBe(false);
    expect(meets(event, "state.temperature<=2150")).toBe(true);
    expect(meets(event, "state.temperature>2150")).toBe(false);
    expect(meets(event, "state.temperature>2100")).toBe(true);
    expect(meets(event, "state.temperature>=2150")).toBe(true);
    expect(meets(event, "state.temperature>=2151")).toBe(false);
  });

  it("only compares numbers with <, <=, > and >=", () => {
    expect(meets({ v: "b" }, "v>a")).toBe(false);
    expect(meets({ v: "10" }, "v>2")).toBe(false);
    expect(meets({ v: 10 }, "v>two")).toBe(false);
    expect(meets({ v: true }, "v>=true")).toBe(false);
  });

  it("tests that a field is present with a bare path, null included", () => {
    expect(meets(press, "state.buttonevent")).toBe(true);
    expect(meets(press, "state")).toBe(true);
    expect(meets({ x: null }, "x")).toBe(true);
    expect(meets(press, "state.presence")).toBe(false);
    expect(meets(press, "attr.name")).toBe(false);
  });

  it("indexes an array with a numeric segment", () => {
    const event = { group: { lights: ["3", "7"] }, scenes: [{ id: "1" }, { id: "4" }] };
    expect(meets(event, "group.lights.1=7")).toBe(true);
    expect(meets(event, "group.lights.1=3")).toBe(false);
    expect(meets(event, "group.lights.1")).toBe(true);
    expect(meets(event, "group.lights.2")).toBe(false);
    expect(meets(event, "scenes.1.id!=1")).toBe(true);
    expect(meets(event, "scenes.1.id!=4")).toBe(false);
    expect(meets({ list: [10, 20] }, "list.1=20")).toBe(true);
    expect(meets({ list: [10, 20] }, "list.0=20")).toBe(false);
    expect(meets({ map: { "0": "zero" } }, "map.0=zero")).toBe(true);
  });

  it("matches any of the alternatives a|b", () => {
    expect(meets(press, "state.buttonevent=1002|2002")).toBe(true);
    expect(meets(press, "state.buttonevent=2002|1002")).toBe(true);
    expect(meets(press, "state.buttonevent=2002|3002")).toBe(false);
    expect(meets(press, "state.buttonevent!=2002|3002")).toBe(true);
    expect(meets(press, "state.buttonevent!=1002|2002")).toBe(false);
    expect(meets(press, "state.buttonevent<1000|1500")).toBe(true);
  });

  it("reads \\| and \\, as a literal | and ,", () => {
    expect(meets({ name: "a|b" }, "name=a\\|b")).toBe(true);
    expect(meets({ name: "a|b" }, "name=a|b")).toBe(false);
    expect(meets({ name: "a,b" }, "name=a\\,b")).toBe(true);
    expect(meets({ name: "b" }, "name=a\\|b|b")).toBe(true);
  });

  it("requires every expression to hold on the same event", () => {
    const event = { r: "sensors", id: "x5", state: { buttonevent: 1002 } };
    expect(meets(event, "r=sensors", "state.buttonevent=1002")).toBe(true);
    expect(meets(event, "r=lights", "state.buttonevent=1002")).toBe(false);
  });

  it("ignores an alternative of another type, except with != where it makes the condition false", () => {
    expect(meets(press, "state.buttonevent=abc|1002")).toBe(true);
    expect(meets(press, "state.buttonevent!=abc|2002")).toBe(false);
  });

  it("is false when the field is missing", () => {
    expect(meets(press, "state.missing=1")).toBe(false);
    expect(meets(press, "state.missing!=1")).toBe(false);
  });

  it("refuses a malformed expression with exit code 2 and the grammar in the hint", () => {
    for (const expression of [
      "",
      "=1",
      ".a=1",
      "a..b",
      "a.=1",
      "a!b",
      "a=",
      "a=1|",
      "a<=",
      "a=|1",
    ]) {
      let error: unknown;
      try {
        parseUntil(expression);
      } catch (caught) {
        error = caught;
      }
      expect(error, JSON.stringify(expression)).toMatchObject({
        exitCode: 2,
        kind: "usage",
        code: "invalid_until",
      });
      expect((error as { message: string }).message).toContain(`"${expression}"`);
      expect((error as { hint: string }).hint).toMatch(/path\[operator value\]/);
      expect((error as { hint: string }).hint).toContain("!=");
    }
  });
});

describe("paths a schema knows", () => {
  const schema = z.looseObject({
    e: z.enum(["changed"]),
    state: z.record(z.string(), z.unknown()).optional(),
    scenes: z.array(z.object({ id: z.string() })).optional(),
    color: z.union([z.number(), z.object({ x: z.number() })]),
  });

  it("knows the keys of an object, any key of a record, an index of an array and the options of a union", () => {
    expect(pathKnown(schema, ["e"])).toBe(true);
    expect(pathKnown(schema, ["state", "buttonevent"])).toBe(true);
    expect(pathKnown(schema, ["scenes", "0", "id"])).toBe(true);
    expect(pathKnown(schema, ["color", "x"])).toBe(true);
  });

  it("does not know other keys, even on a loose object, nor a path through a scalar", () => {
    expect(pathKnown(schema, ["buttonevent"])).toBe(false);
    expect(pathKnown(schema, ["scenes", "first"])).toBe(false);
    expect(pathKnown(schema, ["scenes", "0", "name"])).toBe(false);
    expect(pathKnown(schema, ["e", "x"])).toBe(false);
  });
});
