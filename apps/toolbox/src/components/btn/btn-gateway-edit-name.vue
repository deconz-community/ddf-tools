<script setup lang="ts">
import { config } from "@deconz-community/api-client/gateway";
import { toastError } from "~/lib/handleError";

// The `name` field of `config.update`, required here: the dialog always sends one.
const nameSchema = config.update.params.name.schema.unwrap();

const props = defineProps<{
  gateway: string;
}>();

const gateway = useGateway(toRef(props, "gateway"));

const editName = useDialogAction(() => {
  if (!gateway.config) return;

  const currentName = gateway.config.name ?? "";

  return {
    title: "Update gateway name",
    contentComponentProps: {
      label: "Name",
      placeholder: currentName,
    },
    defaultValue: currentName,
    confirmationText: "Save",
    schema: nameSchema,
    onSubmit: async (name) => {
      if (name === currentName) return toast.info("No changes made");

      try {
        await gateway.request(config.update, { name });
        toast.success("Gateway name updated");
        gateway.send({ type: "REFRESH_CONFIG" });
      } catch (error) {
        console.error(error);
        toastError(error);
      }
    },
  };
});
</script>

<template>
  <v-btn icon="mdi-pencil" @click="editName()" />
</template>
