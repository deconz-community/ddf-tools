import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import glob from "fast-glob";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import { createValidator } from "../index";

const devicesRoot = resolve(import.meta.dirname, "../../../lib/deconz-rest-plugin/devices");

describe("zcl:cluster parse function", () => {
  const validator = createValidator();
  let baseDDF: any;

  beforeAll(async () => {
    const genericFiles = await glob("generic/**/*.json", { cwd: devicesRoot, absolute: true });
    const generics = await Promise.all(
      genericFiles.map(async (path) => ({
        path,
        data: JSON.parse(await readFile(path, "utf-8")),
      })),
    );
    generics.sort((a, b) =>
      a.data.schema !== b.data.schema
        ? a.data.schema.localeCompare(b.data.schema)
        : b.path.localeCompare(a.path),
    );
    for (const file of generics) {
      if (file.data.ddfvalidate === false) continue;
      validator.loadGeneric(file.data);
    }

    baseDDF = JSON.parse(await readFile(resolve(devicesRoot, "aeotec/water_sensor.json"), "utf-8"));
  });

  function withParse(parse: Record<string, unknown>) {
    const ddf = structuredClone(baseDDF);
    const item = ddf.subdevices[0].items.find((item: any) => item.parse !== undefined);
    item.parse = parse;
    return ddf;
  }

  it.each([
    { fn: "zcl:cluster", cl: "0x0006", script: "handler.js" },
    { fn: "zcl:cluster", cl: ["0x0006", "0xFC11"], ep: 1, script: "handler.js" },
    { fn: "zcl:cluster", cl: ["0x0006", "0x0008", "0x0300", "0xFC11"], script: "handler.js" },
    { fn: "zcl:cluster", cl: "0x0006", eval: "Item.val = 1" },
  ])("accepts %j", (parse) => {
    expect(validator.validate(withParse(parse))).toBeDefined();
  });

  it.each([
    { fn: "zcl:cluster", cl: "0x0006", at: "0x0000", script: "handler.js" },
    { fn: "zcl:cluster", cl: "0x0006", mf: "0x1234", script: "handler.js" },
    { fn: "zcl:cluster", cl: "0x0006", cmd: "0x0a", script: "handler.js" },
    { fn: "zcl:cluster", cl: [], script: "handler.js" },
    {
      fn: "zcl:cluster",
      cl: ["0x0006", "0x0008", "0x0300", "0xFC11", "0x0001"],
      script: "handler.js",
    },
    { fn: "zcl:cluster", script: "handler.js" },
    { fn: "zcl:cluster", cl: "0x0006" },
    { fn: "zcl:cluster", cl: "0x0006", eval: "Item.val = 1", script: "handler.js" },
  ])("rejects %j", (parse) => {
    expect(() => validator.validate(withParse(parse))).toThrow();
  });
});
