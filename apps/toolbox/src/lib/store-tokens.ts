import { reactive } from "vue";
import { token } from "@deconz-community/api-client/store";
import type { StoreClient, StoreToken } from "./store-api";

export interface TokenManagerState {
  tokens: StoreToken[];
  revealedSecret?: { name: string; secret: string };
  error: string;
}

/** Store tokens of the signed-in account, managed from a browser session. */
export function createTokenManager(client: StoreClient) {
  const state = reactive<TokenManagerState>({ tokens: [], error: "" });

  async function refresh() {
    try {
      state.tokens = (await client.request(token.list)).items;
    } catch {
      state.error = "The tokens could not be loaded.";
    }
  }

  async function create(name: string) {
    const trimmed = name.trim();
    if (!trimmed) {
      state.error = "Enter a name for the token.";
      return;
    }
    try {
      const { secret, ...created } = await client.request(token.create, { name: trimmed });
      state.error = "";
      state.revealedSecret = { name: created.name, secret };
      await refresh();
    } catch {
      state.error = "The token could not be created.";
    }
  }

  async function revoke(id: string) {
    try {
      await client.request(token.delete, { id });
      state.error = "";
      await refresh();
    } catch {
      state.error = "The token could not be revoked.";
    }
  }

  function dismissSecret() {
    state.revealedSecret = undefined;
  }

  return { state, refresh, create, revoke, dismissSecret };
}
