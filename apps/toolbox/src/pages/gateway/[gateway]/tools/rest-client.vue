<script setup lang="ts">
import type { Component } from "vue";
import { ApiError, config } from "@deconz-community/api-client/gateway";
import { useRouteQuery } from "@vueuse/router";
import { saveAs } from "file-saver";
import { z } from "zod";
import BtnGatewayDownloadBackup from "~/components/btn/btn-gateway-download-backup.vue";
import { explorerEndpoints, findExplorerEndpoint } from "~/lib/gateway-explorer";

const props = defineProps<{
  gateway: string;
}>();

const fancyUI = ref(true);

const queryEndpoint = useRouteQuery<string>("endpoint", "config.get");

const selected = computed(() => findExplorerEndpoint(queryEndpoint.value));

// #region API Tree

interface APITree {
  id?: string;
  title: string;
  props?: Record<string, any>;
  children?: APITree[];
}

const apiTree = computed<APITree[]>(() => {
  const tree = new Map<string, APITree>();
  for (const { id, endpoint } of explorerEndpoints()) {
    let leaf = tree.get(endpoint.category);
    if (!leaf) {
      leaf = { title: endpoint.category, children: [] };
      tree.set(endpoint.category, leaf);
    }
    leaf.children!.push({
      id,
      title: id,
      props: { subtitle: `${endpoint.method} ${endpoint.path || "/"}` },
    });
  }
  return [...tree.values()].sort((a, b) => a.title.localeCompare(b.title));
});

function selectAPI(params: unknown) {
  const id = z
    .array(z.string())
    .length(1)
    .transform((a) => a[0])
    .safeParse(params);

  if (!id.success || !id.data) return;

  queryEndpoint.value = id.data;
}

// #endregion

// #region Gateway

const endpoint = computed(() => selected.value?.endpoint);

const endpointsParams = computed(() => {
  if (endpoint.value === undefined) return [];

  return Object.entries(endpoint.value.params).filter(
    ([_name, parameter]) => parameter.knownParam !== "hidden",
  );
});

const gateway = useGateway(toRef(props, "gateway"));

const loading = ref(false);
const params = ref<Record<string, any>>({});

type Response = { ok: true; value: unknown } | { ok: false; error: unknown };
const response = ref<Response | undefined>(undefined);

watch(selected, () => {
  loading.value = false;
  params.value = {};
  response.value = undefined;
});

/** What the explorer shows of a failure: every field of the `ApiError`. */
function describeError(error: unknown) {
  if (!(error instanceof ApiError)) return { message: String(error) };
  const { kind, code, status, message, details, partial, method, url } = error;
  return { kind, code, status, message, method, url, details, partial };
}

async function send() {
  if (!endpoint.value) return toast.error("No endpoint selected");

  loading.value = true;
  response.value = undefined;

  // Empty fields are left out, so that optional parameters stay unset.
  const values = Object.fromEntries(
    Object.entries(toRaw(params.value)).filter(
      ([, value]) => value !== undefined && value !== null && value !== "",
    ),
  );

  try {
    response.value = { ok: true, value: await gateway.request(endpoint.value, values as any) };
  } catch (error) {
    response.value = { ok: false, error: describeError(error) };
  } finally {
    loading.value = false;
  }
}
// #endregion

// #region Extra tools
const extraTools = computed<Component[]>(() => {
  const tools: Component[] = [];
  if (endpoint.value === config.export) tools.push(BtnGatewayDownloadBackup);
  return tools;
});
// #endregion

function download(data: Blob) {
  const name =
    data instanceof File
      ? data.name
      : typeof params.value.hash === "string"
        ? `${params.value.hash}.ddb`
        : "data.dat";
  saveAs(data, name);
}

/** The object editor takes any JSON value; its typing only says objects. */
function asRecord(data: unknown) {
  return data as Record<string, any>;
}

function isBlob(data: unknown): data is Blob {
  return data instanceof Blob;
}
</script>

<template>
  <v-alert
    v-show="gateway.state?.can({ type: 'REQUEST' } as any) !== true"
    class="ma-2"
    type="error"
    text="Gateway offline, please check the settings."
  />
  <v-card class="ma-2">
    <v-card-title> REST Client </v-card-title>
    <v-card-text> This tool allows you to send requests to the gateway's API. </v-card-text>
  </v-card>
  <v-divider />
  <template v-if="gateway.state?.can({ type: 'REQUEST' } as any)">
    <div class="d-flex flex-wrap flex-lg-nowrap">
      <v-card min-width="300px" class="ma-2 mr-0">
        <v-card-title> Endpoints </v-card-title>
        <v-card-text>
          <VTreeview
            :items="apiTree"
            active-strategy="single-independent"
            mandatory
            density="compact"
            activatable
            item-value="id"
            @update:activated="selectAPI"
          />
        </v-card-text>
      </v-card>
      <v-card v-if="endpoint" class="ma-2 flex-grow-1">
        <v-form @submit.prevent="send()">
          <v-card-title>
            {{ endpoint.method }}
            {{ endpoint.path || "/" }}
            <v-chip v-if="endpoint.destructive" color="error" size="small" class="ml-2">
              Destructive
            </v-chip>
          </v-card-title>
          <v-card-subtitle class="text-wrap">
            {{ selected?.id }} - {{ endpoint.description }}
          </v-card-subtitle>
          <v-card-text>
            <v-card elevation="3">
              <v-card-title class="d-flex">
                Parameters
                <v-spacer />
                <v-switch
                  v-model="fancyUI"
                  label="Fancy UI"
                  inline
                  hide-details
                  inset
                  color="primary"
                  false-icon="mdi-death-star-variant"
                  true-icon="mdi-death-star"
                />
              </v-card-title>
              <v-card-text v-if="endpointsParams.length === 0"> None </v-card-text>
              <v-card-text v-else>
                <input-rest-client-param
                  v-for="[name, parameter] in endpointsParams"
                  :key="`${selected?.id}/${name}`"
                  v-model="params"
                  :fancy-ui="fancyUI"
                  :gateway="props.gateway"
                  :name="name"
                  :param="parameter"
                />
              </v-card-text>
            </v-card>
            <component
              :is="tool"
              v-for="(tool, index) in extraTools"
              :key="index"
              class="mt-2"
              :gateway="props.gateway"
            />
          </v-card-text>
          <v-card-actions>
            <v-btn
              type="submit"
              color="primary"
              variant="tonal"
              elevation="3"
              size="large"
              :loading="loading"
            >
              Send request
            </v-btn>
          </v-card-actions>
        </v-form>
      </v-card>
    </div>

    <v-card v-if="response" class="ma-2">
      <v-card-title> Response </v-card-title>
      <v-card-text>
        <v-alert
          :text="response.ok ? 'Success' : 'Error'"
          :type="response.ok ? 'success' : 'error'"
        />
        <template v-if="response.ok">
          <v-btn
            v-if="isBlob(response.value)"
            class="ma-2"
            append-icon="mdi-download"
            @click="download(response.value)"
          >
            Download Blob
          </v-btn>
          <p v-else-if="response.value === undefined" class="mt-6 ma-2">No content</p>
          <object-editor
            v-else
            :model-value="asRecord(response.value)"
            :error="false"
            height="800px"
          />
        </template>
        <object-editor
          v-else
          :model-value="asRecord(response.error)"
          :error="false"
          height="800px"
        />
      </v-card-text>
    </v-card>
  </template>
</template>

<route lang="json">
{
  "meta": {
    "layout": "gateway",
    "hideLevelTwoSidebar": false
  }
}
</route>
