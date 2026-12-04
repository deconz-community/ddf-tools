<script setup lang="ts">
const props = defineProps<{
  gateway: string;
}>();

const gateway = useGateway(toRef(props, "gateway"));

const baseUrl = gateway.select((state) => state.context.gateway?.options.baseUrl);

// The archive `config.export` prepares, served by the gateway's web server.
const downloadUrl = computed(() =>
  baseUrl.value ? `${baseUrl.value.replace(/\/$/, "")}/deCONZ.tar.gz` : undefined,
);
</script>

<template>
  <v-btn
    append-icon="mdi-download"
    size="large"
    variant="elevated"
    :disabled="!downloadUrl"
    :href="downloadUrl"
  >
    Download backup
  </v-btn>
</template>
