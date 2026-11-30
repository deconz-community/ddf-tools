import type { GenericsData } from "../types";
import { z } from "zod";
import * as cf from "../custom-formats";

const zclGlobal = z.strictObject({
  ep: z
    .optional(cf.endpoint())
    .describe("Endpoint, 255 means any endpoint, 0 means auto selected from subdevice."),
  cl: cf.hexa(4).describe("Cluster ID."),
  at: z.optional(cf.hexa(4).or(z.array(cf.hexa(4)))).describe("Attribute ID."),
  mf: z
    .optional(cf.hexa(4))
    .describe("Manufacturer code, must be set to 0x0000 for non manufacturer specific commands."),
  cmd: z.optional(z.union([z.literal("any"), cf.hexa(2)])).describe("Zigbee command."),
  fc: z.optional(cf.hexa(2).or(z.number())).describe("Zigbee command frame control."),
  eval: z
    .optional(cf.javascript())
    .describe("Javascript expression to transform the attribute value to the Item value."),
  script: z.optional(cf.filePath()).describe("Relative path of a Javascript .js file."),
});

const zclCommon = {
  read: zclGlobal.extend({}),
  parse: zclGlobal.extend({}),
  write: zclGlobal.extend({
    "state.timeout": z.optional(z.number()),
    "change.timeout": z.optional(z.number()),
    dt: z.optional(cf.hexa(2)).describe("Data type."),
  }),
};

export function readFunction() {
  return z
    .discriminatedUnion("fn", [
      z.strictObject({
        fn: z.literal("none"),
      }),
      zclCommon.read.extend({
        fn: z
          .optional(z.literal("zcl:attr"))
          .describe("Generic function to parse ZCL values from ZCL attributes."),
      }),
      zclCommon.read.extend({
        fn: z
          .literal("zcl:cmd")
          .describe("Generic function to parse ZCL values from read/report commands."),
      }),
      z.strictObject({
        fn: z
          .literal("tuya")
          .describe("Generic function to read all Tuya datapoints. It has no parameters."),
      }),
    ])
    .refine((data) => !("eval" in data && "script" in data), {
      message: "eval and script should not both be present",
    });
}

export function parseFunction(generics: GenericsData) {
  return z
    .discriminatedUnion("fn", [
      zclCommon.parse.extend({
        fn: z
          .optional(z.literal("zcl:attr"))
          .describe("Generic function to parse ZCL values from ZCL attributes."),
        cppsrc: z.optional(z.string()).describe("Unused"),
      }),
      zclCommon.parse.extend({
        fn: z
          .literal("zcl:cmd")
          .describe("Generic function to parse ZCL values from read/report commands."),
      }),
      zclCommon.parse
        .pick({
          ep: true,
          eval: true,
          script: true,
        })
        .extend({
          fn: z
            .literal("zcl:cluster")
            .describe(
              "Generic function that filters ZCL frames by cluster ID only and passes them to a Javascript handler.",
            ),
          cl: cf
            .hexa(4)
            .or(z.array(cf.hexa(4)).min(1).max(4))
            .describe("Cluster ID or array of up to 4 cluster IDs."),
        }),
      z.strictObject({
        fn: z
          .literal("ias:zonestatus")
          .describe(
            "Generic function to parse IAS ZONE status change notifications or zone status from read/report command.",
          ),
        mask: z
          .optional(z.enum(["alarm1", "alarm2"]).or(z.literal("alarm1,alarm2")))
          .describe("Sets the bitmask for Alert1 and Alert2 item of the IAS Zone status."),
      }),
      z.strictObject({
        fn: z.literal("numtostr").describe("Generic function to to convert number to string."),
        srcitem: z
          .enum(generics.attributes, {
            error: (issue) => {
              if (issue.code === "invalid_value")
                return `Invalid enum value. Expected item from generic attributes definition, received '${issue.input}'`;
              return issue.message;
            },
          })
          .describe("The source item holding the number."),
        op: z
          .enum(["lt", "le", "eq", "gt", "ge"])
          .describe("Comparison operator (lt | le | eq | gt | ge)"),
        to: cf.flatNumberStringTupleInArray().describe("Array of (num, string) mappings"),
      }),
      z.strictObject({
        fn: z
          .literal("time")
          .describe(
            "Specialized function to parse time, local and last set time from read/report commands of the time cluster and auto-sync time if needed.",
          ),
      }),
      zclCommon.parse
        .pick({
          ep: true,
          at: true,
          mf: true,
          eval: true,
          script: true,
        })
        .extend({
          fn: z
            .literal("xiaomi:special")
            .describe("Generic function to parse custom Xiaomi attributes and commands."),
          idx: cf.hexa(2).describe("A 8-bit string hex value."),
        }),
      zclCommon.parse.pick({ eval: true, script: true }).extend({
        fn: z.literal("tuya").describe("Generic function to parse Tuya data."),
        dpid: z.number().describe("Data point ID. 1-255 the datapoint ID."),
      }),
    ])
    .refine((data) => !("eval" in data && "script" in data), {
      message: "eval and script should not both be present",
    });
}

export function writeFunction() {
  return z
    .discriminatedUnion("fn", [
      z.strictObject({
        fn: z.literal("none"),
      }),
      zclCommon.write.extend({
        fn: z
          .optional(z.literal("zcl:attr"))
          .describe("Generic function to parse ZCL values from ZCL attributes."),
        cppsrc: z.optional(z.string()),
      }),
      zclCommon.write.extend({
        fn: z
          .literal("zcl:cmd")
          .describe("Generic function to parse ZCL values from read/report commands."),
      }),
      zclCommon.write.pick({ eval: true, script: true }).extend({
        fn: z.literal("tuya").describe("Generic function to write Tuya data."),
        dpid: z.number().describe("Data point ID. 1-255 the datapoint ID."),
        dt: cf.hexa(2).describe("Data type."),
      }),
    ])
    .refine((data) => !("eval" in data && "script" in data), {
      message: "eval and script should not both be present",
    });
}
