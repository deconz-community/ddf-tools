<script setup lang="ts">
import { ddf } from "@deconz-community/api-client/gateway";
import { decode } from "@deconz-community/ddf-bundler";
import type { Bundle } from "@deconz-community/ddf-bundler";

const props = defineProps<{
  source: "store" | "gateway";
  gateway?: string;
  hash: string;
}>();

const gateway = useGateway(toRef(props, "gateway"));
const store = useStore();

const inspectorIsActive = ref(false);
const bundleRef = ref<ReturnType<typeof Bundle> | undefined>();

async function inspect(hash: string) {
  switch (props.source) {
    case "store": {
      const bundle = await store.downloadBundle(hash).catch(() => undefined);

      if (!bundle) return toast.error(`Error while downloading bundle from the store`);

      const decoded = await decode(bundle);

      bundleRef.value = decoded;
      bundleRef.value.data.name = hash;
      inspectorIsActive.value = true;

      return;
    }
    case "gateway": {
      try {
        const bundle = await gateway.request(ddf.getBundle, { hash });
        bundleRef.value = await decode(bundle);
        bundleRef.value.data.name = hash;
        inspectorIsActive.value = true;
        return;
      } catch (error) {
        console.error(error);
      }
    }
  }

  bundleRef.value = undefined;
  inspectorIsActive.value = false;
  toast.error("Failed to download bundle");
}
</script>

<template>
  <v-tooltip text="Inspect DDF Bundle">
    <template #activator="{ props: localProps }">
      <v-chip
        v-bind="localProps"
        class="ma-2 text-uppercase"
        color="grey"
        append-icon="mdi-magnify"
        :text="props.hash.slice(0, 10)"
        @click="inspect(props.hash)"
      />
    </template>
  </v-tooltip>

  <v-dialog v-model="inspectorIsActive">
    <template #default>
      <v-card title="Inspect Bundle">
        <v-card-text>
          <bundle-editor v-if="bundleRef" v-model="bundleRef" variant="outlined" class="ma-2" />
        </v-card-text>

        <v-card-actions>
          <v-spacer />

          <v-btn text="Close Dialog" @click="inspectorIsActive = false" />
        </v-card-actions>
      </v-card>
    </template>
  </v-dialog>
</template>
