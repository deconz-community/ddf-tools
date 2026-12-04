<script setup lang="ts">
import type { ParamDefinition } from "@deconz-community/api-client/gateway";
import { paramInput } from "~/lib/gateway-explorer";

// #region Props
const props = defineProps<{
  gateway: string;
  name: string;
  param: ParamDefinition;
  fancyUi: boolean;
}>();

const model = defineModel<Record<string, any>>({ default: () => ({}) });

const value = computed({
  get: () => model.value[props.name],
  set: (value) => (model.value[props.name] = value),
});
// #endregion

const gateway = useGateway(props.gateway);

const input = computed(() => paramInput(props.param));

const label = computed(() => `${props.name} (${props.param.in}) – ${props.param.description}`);

const sampleValue = computed(() => {
  const { sample } = props.param;
  // A sample may be computed from the gateway's state.
  if (typeof sample === "function") return (sample as (gateway: unknown) => unknown)(gateway);
  return sample;
});

// #region Gateway Data
const devicesUniqueId = computed(() => {
  return Array.from(gateway.devices?.entries() ?? [])
    .map(([uniqueid, device]) => ({
      key: uniqueid,
      name: device.name ?? uniqueid,
      props: {
        subtitle: uniqueid,
      },
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
});

const sensorsUniqueId = computed(() => {
  return Array.from(gateway.devices?.values() ?? [])
    .flatMap((device) =>
      device.subdevices.map((subdevice) => ({
        key: subdevice.uniqueid,
        name: `${device.name ?? device.uniqueid} (${subdevice.type ?? "?"})`,
        props: {
          subtitle: subdevice.uniqueid,
        },
      })),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
});

const bundlesHash = computed(() => {
  return Array.from(gateway.bundles?.entries() ?? [])
    .map(([hash, bundle]) => ({
      key: hash,
      name: `${bundle.product ?? "?"} (${hash.substring(0, 8)})`,
      props: {
        subtitle: bundle.last_modified,
      },
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
});

/** The picker of a well-known parameter, when the toolbox has the data. */
const picker = computed(() => {
  switch (props.param.knownParam) {
    case "device/uniqueid":
      return { items: devicesUniqueId.value, refresh: "REFRESH_DEVICES" as const };
    case "sensor/uniqueid":
      return { items: sensorsUniqueId.value, refresh: "REFRESH_DEVICES" as const };
    case "bundle/hash":
      return { items: bundlesHash.value, refresh: "REFRESH_BUNDLES" as const };
    default:
      return undefined;
  }
});
// #endregion

// #region Set default value
if (picker.value) {
  gateway.send({ type: picker.value.refresh });
  const selectFirst = () => (value.value = picker.value?.items[0]?.key ?? sampleValue.value);
  selectFirst();
  if (picker.value.items.length === 0)
    watchOnce(
      refDebounced(
        computed(() => picker.value?.items),
        200,
      ),
      selectFirst,
    );
} else {
  value.value = sampleValue.value;
}
// #endregion
</script>

<template>
  <v-file-input v-if="input.kind === 'file'" v-model="value" :label="label" />
  <v-autocomplete
    v-else-if="props.fancyUi && picker"
    v-model="value"
    clearable
    :label="label"
    :items="picker.items"
    item-title="name"
    item-value="key"
    item-props="props"
    append-icon="mdi-refresh"
    @click:append="gateway.send({ type: picker.refresh })"
  />
  <v-select
    v-else-if="input.kind === 'select'"
    v-model="value"
    clearable
    :label="label"
    :items="input.options"
  />
  <v-text-field v-else-if="input.kind === 'text'" v-model="value" :label="label" />
  <v-text-field
    v-else-if="input.kind === 'number'"
    v-model.number="value"
    type="number"
    :label="label"
  />
  <v-checkbox v-else-if="input.kind === 'boolean'" v-model="value" :label="label" />
  <template v-else>
    <p class="text-caption">{{ label }}</p>
    <ObjectEditor v-model="value" :error="false" />
  </template>
</template>
